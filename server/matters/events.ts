// A matter's event stream: every event is stored in matter_event (its seq is the SSE id, so a
// screen resumes from Last-Event-ID) and handed to the live subscribers of this process. Streaming
// text (`delta`) is only sent live: the final message replaces it.
import type { MatterEvent } from "../api-types.ts";
import type { Sql } from "../db.ts";

type Listener = (seq: number | null, event: MatterEvent) => void;

const listeners = new Map<string, Set<Listener>>();
const keyOf = (org: string, matter: number) => `${org}:${matter}`;

export async function emit(db: Sql, org: string, matter: number, event: MatterEvent): Promise<number | null> {
  let seq: number | null = null;
  if (event.kind !== "delta") {
    const [row] = await db<{ seq: number }[]>`
      insert into matter_event (matter, kind, data) values (${matter}, ${event.kind}, ${db.json(event as never)}) returning seq`;
    seq = row!.seq;
  }
  for (const l of listeners.get(keyOf(org, matter)) ?? []) l(seq, event);
  return seq;
}

export function subscribe(org: string, matter: number, listener: Listener): () => void {
  const key = keyOf(org, matter);
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key)!.add(listener);
  return () => {
    const set = listeners.get(key);
    set?.delete(listener);
    if (set && !set.size) listeners.delete(key);
  };
}

/** The matters someone is watching in this process, per organization. */
export function watched(): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const key of listeners.keys()) {
    const at = key.lastIndexOf(":");
    const org = key.slice(0, at);
    if (!out.has(org)) out.set(org, []);
    out.get(org)!.push(Number(key.slice(at + 1)));
  }
  return out;
}
