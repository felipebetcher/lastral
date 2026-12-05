// What every tool call knows: whose access it acts with, which matter, task and turn it serves,
// and what it collects for the turn (library scopes consulted, pictures for the model to see).
import type Anthropic from "@anthropic-ai/sdk";
import type { Sql } from "../../db.ts";
import { loadLibrary, type Library } from "../library.ts";

export type Picture = Anthropic.TextBlockParam | Anthropic.ImageBlockParam | Anthropic.DocumentBlockParam;

export type TaskRef = { id: number; n: number; folder: string };

export type ToolContext = {
  db: Sql;
  org: string;
  /** The person whose access every tool uses. */
  person: number;
  matter: number;
  /** The task this agent is, or null for the lead. */
  task: TaskRef | null;
  turn: number;
  /** The last library_change.seq when the turn started. */
  seenSeq: number;
  /** Library scopes the turn consulted ("library", "library/Contratos", …). */
  scopes: Set<string>;
  /** Images and PDFs `read` returned in this call, shown to the model after its output. */
  pictures: Picture[];
  library(): Promise<Library>;
};

export function toolContext(base: Omit<ToolContext, "pictures" | "library">): ToolContext {
  let lib: Promise<Library> | undefined;
  return { ...base, pictures: [], library: () => (lib ??= loadLibrary(base.db, base.person)) };
}

/** Records the documents a call showed the agent: whoever the matter is shared with must read them. */
export async function recordSources(c: ToolContext, docs: Iterable<number>) {
  const ids = [...new Set(docs)];
  if (!ids.length) return;
  await c.db`
    insert into matter_source (matter, doc) select ${c.matter}, unnest(${ids}::bigint[])
    on conflict do nothing`;
}

/** An error the agent reads as the tool's answer. */
export class ToolError extends Error {}
