// GET /api/live: the person's view of the organization, kept current (docs/design.md, section 9).
// On connect it sends every part (who they are, their library, their matters); after a write it
// sends the changed part again, whole, recomputed for each person (grants make each library
// different). A reconnect simply starts over, so the stream keeps no ids.
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { LiveEvent } from "./api-types.ts";
import { orgOf, personOf } from "./auth.ts";
import { onChange, type Part } from "./bus.ts";
import type { AppEnv } from "./context.ts";
import { dbOf } from "./db.ts";
import { libraryOf } from "./library/routes.ts";
import { matterList } from "./matters/state.ts";

const heartbeatMs = 15_000;
// A write comes in bursts (an upload's version, job and steps; a turn's messages): one recompute.
const debounceMs = 150;
const parts: Part[] = ["me", "library", "matters"];

type Conn = { person: number; send(data: string): Promise<void>; sent: Partial<Record<Part, string>> };

const conns = new Map<string, Set<Conn>>();
const pending = new Map<string, Set<Part>>();
// Per organization, sends happen one after another, so an older recompute never lands after a newer one.
const queues = new Map<string, Promise<void>>();

function serial(org: string, job: () => Promise<void>): Promise<void> {
  const next = (queues.get(org) ?? Promise.resolve()).then(job).catch((e) => console.error("live update failed", e));
  queues.set(org, next);
  void next.then(() => queues.get(org) === next && queues.delete(org));
  return next;
}

async function partOf(org: string, person: number, part: Part): Promise<LiveEvent> {
  const db = dbOf(org);
  switch (part) {
    case "me": {
      const [p, o] = await Promise.all([personOf(org, person), orgOf(org)]);
      return { kind: "me", person: p!, org: o! };
    }
    case "library":
      return { kind: "library", nodes: await libraryOf(db, person) };
    case "matters":
      return { kind: "matters", matters: await matterList(db, org, person) };
  }
}

/** Sends the parts to the connections, computed once per person; a part that did not change for a connection is not sent again. */
async function push(org: string, to: Conn[], which: Part[]) {
  const byPerson = new Map<number, Conn[]>();
  for (const c of to) byPerson.set(c.person, [...(byPerson.get(c.person) ?? []), c]);
  await Promise.all(
    [...byPerson].map(async ([person, list]) => {
      const events = await Promise.all(which.map((part) => partOf(org, person, part)));
      for (const [i, part] of which.entries()) {
        const data = JSON.stringify(events[i]);
        for (const c of list) {
          if (c.sent[part] === data) continue;
          c.sent[part] = data;
          await c.send(data).catch(() => {});
        }
      }
    }),
  );
}

onChange((org, part) => {
  if (!conns.get(org)?.size) return;
  let batch = pending.get(org);
  if (!batch) {
    pending.set(org, (batch = new Set()));
    setTimeout(() => {
      pending.delete(org);
      void serial(org, () => push(org, [...(conns.get(org) ?? [])], [...batch!]));
    }, debounceMs);
  }
  batch.add(part);
});

export const live = new Hono<AppEnv>().get("/", (c) => {
  const org = c.get("org");
  const person = c.get("person").id;
  return streamSSE(c, async (stream) => {
    const conn: Conn = { person, sent: {}, send: (data) => stream.writeSSE({ data }) };
    // Listening before the first parts are computed: a write in between is sent after them.
    if (!conns.has(org)) conns.set(org, new Set());
    conns.get(org)!.add(conn);
    const beat = setInterval(() => void stream.write(": ping\n\n").catch(() => {}), heartbeatMs);
    const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
    try {
      // Without its first parts the screen has nothing to go on: end, and the browser reconnects.
      let sent = true;
      await serial(org, () => push(org, [conn], parts).catch((e) => ((sent = false), Promise.reject(e))));
      if (sent && !stream.aborted) await closed;
    } finally {
      clearInterval(beat);
      const set = conns.get(org);
      set?.delete(conn);
      if (set && !set.size) conns.delete(org);
    }
  });
});
