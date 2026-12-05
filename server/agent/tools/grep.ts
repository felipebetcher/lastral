// grep(pattern, { in, titles }): exact search over the index sections the person can read.
// Candidates come from Postgres (`~*`, served by the trigram indexes) when the pattern means the
// same there; otherwise every section in scope is scanned in JS. Lines always come from the JS
// RegExp, so the answer is exact either way.
import { addressOf, resolve, ROOT, subtree, type LibNode, type Section } from "../library.ts";
import { recordSources, ToolError, type ToolContext } from "./context.ts";
import { formatGrep, snippet, type Hit } from "./grep-format.ts";

export type Pattern = string | { $regexp: string; flags: string };

export function toRegExp(p: Pattern): RegExp {
  try {
    if (typeof p === "string") return new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    if (p && typeof p.$regexp === "string") return new RegExp(p.$regexp, p.flags.replace(/[gy]/g, ""));
  } catch (e) {
    throw new ToolError(`grep: ${(e as Error).message}`);
  }
  throw new ToolError("grep(pattern): a RegExp such as /aviso prévio/i, or a string matched literally, ignoring case.");
}

/** The pattern as the agent writes it, for the calls that expand a branch. */
export const patternText = (p: Pattern) => (typeof p === "string" ? JSON.stringify(p) : `/${p.$regexp}/${p.flags}`);

/** The same pattern for Postgres's regex engine, or null when its meaning could differ there. */
export function pgPattern(re: RegExp): string | null {
  const s = re.source;
  if (/\(\?[=!<]|\\[pPkuxc]|\\[1-9]|\(\?</.test(s) || re.flags.includes("u") || re.flags.includes("s")) return null;
  return s.replace(/\\b/g, "\\y").replace(/\\B/g, "\\Y");
}

type Target = { doc: LibNode; titlePath: string[] };

export async function grep(c: ToolContext, pattern: Pattern, opts: { in?: string | string[]; titles?: boolean } = {}): Promise<string> {
  const re = toRegExp(pattern);
  const lib = await c.library();
  const scopes = opts.in === undefined ? [ROOT] : (Array.isArray(opts.in) ? opts.in : [opts.in]).map((s) => String(s).trim().replace(/\/+$/, ""));
  const targets: Target[] = [];
  for (const s of scopes) {
    if (s.startsWith("work")) throw new ToolError(`grep searches the library; read work files with read(${JSON.stringify(s)}).`);
    const r = resolve(lib, s);
    if (!r) throw new ToolError(`${s}: not found.`);
    c.scopes.add(r.kind === "root" ? ROOT : addressOf(r.node));
    if (r.kind === "document") {
      targets.push({ doc: r.node, titlePath: r.titlePath });
      // A document's scope takes in its attachments.
      if (!r.titlePath.length) for (const n of lib.nodes) if (n.kind === "document" && n.path.startsWith(`${r.node.path}/`)) targets.push({ doc: n, titlePath: [] });
    } else {
      const prefix = r.kind === "root" ? "" : `${r.node.path}/`;
      for (const n of lib.nodes) if (n.kind === "document" && n.path.startsWith(prefix)) targets.push({ doc: n, titlePath: [] });
    }
  }
  const docs = [...new Map(targets.filter((t) => t.doc.hash).map((t) => [t.doc.id, t.doc])).values()];
  const candidates = await candidatesOf(c, docs, re, opts.titles ?? false);
  const hits: Hit[] = [];
  const hitDocs = new Set<number>();
  for (const doc of docs) {
    const inDoc = candidates.get(doc.id);
    const paths = targets.filter((t) => t.doc.id === doc.id).map((t) => t.titlePath);
    for (const s of inDoc ?? []) {
      if (!paths.some((p) => subtree([s], p).length)) continue;
      const titleHit = s.titlePath.length > 0 && re.test(s.title);
      const lines = opts.titles
        ? []
        : s.text.split("\n").flatMap((text, i) => (re.test(text) ? [{ n: i + 1, text: snippet(text, re) }] : []));
      if (!titleHit && !lines.length) continue;
      hitDocs.add(doc.id);
      hits.push({ segments: [...doc.path.split("/"), ...s.titlePath], nodeDepth: doc.path.split("/").length, ord: s.ord, words: s.words, titleHit, lines });
    }
  }
  await recordSources(c, hitDocs);
  const scopeText = scopes.length === 1 ? scopes[0]! : ROOT;
  if (!hits.length) {
    const unindexed = targets.filter((t) => !t.doc.hash || (t.doc.ingest && t.doc.ingest.state !== "done")).length;
    return `No match for ${patternText(pattern)} in ${scopes.join(", ")} (${docs.length} documents searched${unindexed ? `; ${unindexed} not indexed yet` : ""}).`;
  }
  const inArg = (address: string) => `grep(${patternText(pattern)}, { in: ${JSON.stringify(address)}${opts.titles ? ", titles: true" : ""} })`;
  return formatGrep(hits, { scope: scopeText, call: inArg });
}

async function candidatesOf(c: ToolContext, docs: LibNode[], re: RegExp, titles: boolean): Promise<Map<number, Section[]>> {
  const out = new Map<number, Section[]>();
  if (!docs.length) return out;
  const pg = pgPattern(re);
  let rows: Section[] | null = null;
  if (pg) {
    const op = re.flags.includes("i") ? c.db`~*` : c.db`~`;
    try {
      rows = await c.db<Section[]>`
        select s.id, s.doc, s.hash, s.ord, s.title_path as "titlePath", s.depth, s.title, s.text, s.pages, s.words
        from section s join unnest(${docs.map((d) => d.id)}::bigint[], ${docs.map((d) => d.hash!)}::text[]) as d(doc, hash)
          on d.doc = s.doc and d.hash = s.hash
        where s.title ${op} ${pg} ${titles ? c.db`` : c.db`or s.text ${op} ${pg}`}
        order by s.doc, s.ord`;
    } catch {
      // A pattern Postgres reads differently or rejects: scan in JS instead.
      rows = null;
    }
  }
  if (rows) {
    for (const r of rows) {
      if (!out.has(r.doc)) out.set(r.doc, []);
      out.get(r.doc)!.push(r);
    }
    return out;
  }
  const lib = await c.library();
  for (const d of docs) out.set(d.id, await lib.sections(d.id));
  return out;
}
