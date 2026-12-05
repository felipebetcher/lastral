// read(target, opts): a library section or document (its text, numbered, and its children), a
// work file, or a file under files/. Long text is cut with the exact call that continues it.
import { addressOf, notIndexed, resolve, ROOT, sameTitlePath, subtree, words, type LibNode, type Section } from "../library.ts";
import { recordSources, ToolError, type ToolContext } from "./context.ts";
import { readFile } from "./files.ts";
import { tree } from "./tree.ts";
import { readWork } from "./work.ts";

export type ReadOpts = { deep?: boolean; lines?: [number, number]; sheet?: string; limit?: number; offset?: number };

/** About 6 000 words: enough for a long clause, short enough to keep the context lean. */
export const maxChars = 36_000;

export async function read(c: ToolContext, target: string, opts: ReadOpts = {}): Promise<unknown> {
  if (typeof target !== "string") throw new ToolError("read(target): target is an address such as \"library/…\", \"work/….md\" or \"files/<hash12>.<ext>\".");
  const t = target.trim().replace(/\/+$/, "");
  if (t.startsWith("work/")) return readWork(c, t, opts);
  if (t.startsWith("files/")) return readFile(c, t, opts);
  const lib = await c.library();
  const r = resolve(lib, t);
  if (!r) throw new ToolError(`${t}: not found.${t.startsWith(ROOT) ? "" : " Addresses start with library/, work/ or files/."}`);
  if (r.kind !== "document") return tree(c, t, { depth: 1 });
  c.scopes.add(addressOf(r.node));
  const pending = notIndexed(r.node);
  const sections = await lib.sections(r.node.id);
  if (!sections.length) throw new ToolError(`${t}: ${pending ?? "this document has no text index"}; it cannot be read yet.`);
  const all = subtree(sections, r.titlePath);
  const self = all.find((s) => sameTitlePath(s.titlePath, r.titlePath));
  if (!self) throw new ToolError(`${t}: not found.${suggestion(sections, r.node, r.titlePath)}`);
  await recordSources(c, [r.node.id]);
  const text = opts.deep ? deepText(all, self) : self.text;
  const total = all.reduce((a, s) => a + s.words, 0);
  const pages = [...new Set((opts.deep ? all : [self]).flatMap((s) => s.pages))].sort((a, b) => a - b);
  const head = `${t}  (${pages.length ? `${pages.length > 1 ? `pages ${pages[0]}–${pages.at(-1)}` : `page ${pages[0]}`} · ` : ""}${words(opts.deep ? total : self.words)})`;
  const body = numbered(text, opts.lines, t, opts.deep ?? false);
  const parts = [head, body];
  if (!opts.deep) {
    const children = all.filter((s) => s.depth === self.depth + 1);
    const attachments = r.titlePath.length ? [] : (lib.children.get(r.node.id) ?? []);
    if (children.length || attachments.length) {
      parts.push(
        "",
        "Children:",
        ...children.map((s) => `  ${s.title}  (${words(subtree(sections, s.titlePath).reduce((a, x) => a + x.words, 0))})`),
        ...attachments.map((a) => `  ${a.name}  (attachment: ${addressOf(a)})`),
      );
      if (children.length) parts.push(`Read one with read(${JSON.stringify(`${t}/<title>`)}), or all with read(${JSON.stringify(t)}, { deep: true }).`);
    }
  }
  return parts.join("\n");
}

/** A section and everything below it as one text, each subsection under its heading. */
function deepText(all: Section[], self: Section): string {
  return all
    .map((s) => (s === self ? s.text : `${"#".repeat(Math.min(6, s.depth + 1))} ${s.title}\n\n${s.text}`))
    .filter((x) => x.trim())
    .join("\n\n");
}

/** The text with line numbers (relative to it, as grep counts them), cut to the budget. */
function numbered(text: string, range: [number, number] | undefined, address: string, deep: boolean): string {
  const lines = text.split("\n");
  const from = Math.max(1, range?.[0] ?? 1);
  const to = Math.min(lines.length, range?.[1] ?? lines.length);
  const out: string[] = [];
  let chars = 0;
  for (let n = from; n <= to; n++) {
    const line = `${String(n).padStart(4)}  ${lines[n - 1]}`;
    if (chars + line.length > maxChars && out.length) {
      const opts = deep ? `{ deep: true, lines: [${n}, ${lines.length}] }` : `{ lines: [${n}, ${lines.length}] }`;
      out.push(`… cut at line ${n - 1} of ${lines.length}. Continue: read(${JSON.stringify(address)}, ${opts})`);
      return out.join("\n");
    }
    out.push(line);
    chars += line.length + 1;
  }
  return out.join("\n");
}

/** "Did you mean" for a title path that names no section: the closest ones by title. */
function suggestion(sections: Section[], doc: LibNode, titlePath: string[]): string {
  const wanted = titlePath.at(-1)!.toLowerCase();
  const close = sections
    .filter((s) => s.title && s.titlePath.length)
    .map((s) => ({ s, score: overlap(wanted, s.title.toLowerCase()) }))
    .filter((x) => x.score > 0.3)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  return close.length ? ` Closest: ${close.map((x) => JSON.stringify(addressOf(doc, x.s.titlePath))).join(", ")}.` : ` See tree(${JSON.stringify(addressOf(doc))}).`;
}

function overlap(a: string, b: string): number {
  const wa = new Set(a.split(/\W+/u).filter(Boolean));
  const wb = new Set(b.split(/\W+/u).filter(Boolean));
  if (!wa.size || !wb.size) return 0;
  let n = 0;
  for (const w of wa) if (wb.has(w)) n++;
  return n / Math.max(wa.size, wb.size);
}
