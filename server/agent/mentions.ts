// Mentions in the agent's messages and work files: [[E12]] for evidence, [[library/…]] for a
// folder, document or section, [[work/…]] for a work file. One that names nothing the person can
// read goes back to the agent as an error before anything is shown or written.
import { resolve, subtree } from "./library.ts";
import type { ToolContext } from "./tools/context.ts";

export type Mention = { kind: "evidence"; id: number } | { kind: "library"; address: string } | { kind: "work"; path: string };

const pattern = /\[\[([^\[\]\n]+?)\]\]/g;

/** Every mention in a text, in order, with an optional `|label` dropped. */
export function parseMentions(text: string): { raw: string; mention: Mention | null }[] {
  return [...text.matchAll(pattern)].map((m) => {
    const target = m[1]!.split("|")[0]!.trim();
    const e = /^E(\d+)$/.exec(target);
    if (e) return { raw: m[0], mention: { kind: "evidence", id: Number(e[1]) } };
    if (target === "library" || target.startsWith("library/")) return { raw: m[0], mention: { kind: "library", address: target } };
    if (target.startsWith("work/")) return { raw: m[0], mention: { kind: "work", path: target.slice("work/".length) } };
    return { raw: m[0], mention: null };
  });
}

export type Checked = { errors: string[]; files: { file: number; version: number }[]; evidence: number[] };

export async function checkMentions(c: Pick<ToolContext, "db" | "matter" | "library">, text: string): Promise<Checked> {
  const found = parseMentions(text);
  const out: Checked = { errors: [], files: [], evidence: [] };
  if (!found.length) return out;
  const lib = await c.library();
  const ids = [...new Set(found.flatMap((f) => (f.mention?.kind === "evidence" ? [f.mention.id] : [])))];
  const evidence = ids.length ? await c.db<{ id: number; doc: number }[]>`select id, doc from evidence where id = any(${ids})` : [];
  const evidenceDoc = new Map(evidence.map((e) => [e.id, e.doc]));
  const seen = new Set<string>();
  for (const { raw, mention } of found) {
    if (seen.has(raw)) continue;
    seen.add(raw);
    if (!mention) {
      out.errors.push(`${raw} is not a mention: use [[E12]], [[library/…]] or [[work/….md]].`);
    } else if (mention.kind === "evidence") {
      const doc = evidenceDoc.get(mention.id);
      if (doc === undefined || !lib.byId.has(doc)) out.errors.push(`${raw}: no such evidence; get an id from cite(path, quote).`);
      else out.evidence.push(mention.id);
    } else if (mention.kind === "library") {
      const r = resolve(lib, mention.address);
      let ok = r !== null;
      if (r?.kind === "document" && r.titlePath.length) ok = subtree(await lib.sections(r.node.id), r.titlePath).length > 0;
      if (!ok) out.errors.push(`${raw}: not found in the library.`);
    } else {
      const [file] = await c.db<{ id: number; n: number }[]>`
        select f.id, max(v.n)::int as n from work_file f join work_version v on v.file = f.id
        where f.matter = ${c.matter} and f.path = ${mention.path} group by f.id`;
      if (!file) out.errors.push(`${raw}: no such work file.`);
      else out.files.push({ file: file.id, version: file.n });
    }
  }
  return out;
}
