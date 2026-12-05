// cite(path, quote): verifies the quote is literally in the section (or one below it) and returns
// its evidence id, "E<n>". The same section and quote always give the same id. A miss is an error
// with the closest line, never a fabricated citation.
import { emit } from "../../matters/events.ts";
import { evidenceOf } from "../../matters/evidence.ts";
import { addressOf, resolve, sameTitlePath, subtree, type Section } from "../library.ts";
import { recordSources, ToolError, type ToolContext } from "./context.ts";
import { closestLine, findQuote, locate, normalizeQuote, pagesOf, type PageWord } from "./quote.ts";

export async function cite(c: ToolContext, path: string, quote: string): Promise<string> {
  if (typeof path !== "string" || typeof quote !== "string" || !quote.trim()) throw new ToolError('cite(path, quote): the section\'s address and the exact text, e.g. cite("library/…/CLÁUSULA NONA – DA VIGÊNCIA", "renovando-se automaticamente").');
  const lib = await c.library();
  const r = resolve(lib, path);
  if (!r) throw new ToolError(`${path}: not found.`);
  if (r.kind !== "document") throw new ToolError(`${path} is a folder; cite a document or one of its sections.`);
  const sections = subtree(await lib.sections(r.node.id), r.titlePath);
  if (!sections.length) throw new ToolError(`${path}: not found.`);
  c.scopes.add(addressOf(r.node));
  // The named section first, then the ones below it.
  const ordered = [...sections].sort((a, b) => Number(!sameTitlePath(a.titlePath, r.titlePath)) - Number(!sameTitlePath(b.titlePath, r.titlePath)));
  let found: { s: Section; span: { start: number; end: number } } | null = null;
  for (const s of ordered) {
    const span = findQuote(s.text, quote);
    if (span) {
      found = { s, span };
      break;
    }
  }
  if (!found) {
    const best = ordered.map((s) => ({ s, l: closestLine(s.text, quote) })).find((x) => x.l);
    const hint = best?.l ? ` Closest line, ${addressOf(r.node, best.s.titlePath)} line ${best.l.n}: «${best.l.line}»` : "";
    throw new ToolError(`The quote is not in ${path}: cite only text that is literally there.${hint}`);
  }
  const { s, span } = found;
  const text = normalizeQuote(quote);
  const pages = pagesOf(s.text, span, s.pages);
  let boxes: { page: number; box: number[] }[] = [];
  let exact = true;
  if (pages.length) {
    const words = await c.db<PageWord[]>`select page, seq, text, box from word where hash = ${s.hash} and page = any(${pages}) order by page, seq`;
    if (words.length) {
      const located = locate(words, s.text.slice(span.start, span.end));
      boxes = located?.boxes ?? [];
      exact = located?.exact ?? false;
    }
  }
  // Looked up first, so a repeated citation does not use up an id of the sequence.
  const [had] = await c.db<{ id: number }[]>`select id from evidence where hash = ${s.hash} and title_path = ${s.titlePath} and quote = ${text}`;
  const [row] = had
    ? [had]
    : await c.db<{ id: number }[]>`
        insert into evidence (doc, hash, title_path, quote, pages, boxes, exact, matter, task)
        values (${r.node.id}, ${s.hash}, ${s.titlePath}, ${text}, ${pages}, ${c.db.json(boxes as never)}, ${exact}, ${c.matter}, ${c.task?.id ?? null})
        on conflict (hash, title_path, quote) do update set hash = excluded.hash
        returning id`;
  const id = row!.id;
  await recordSources(c, [r.node.id]);
  const [announced] = await c.db`
    select 1 from matter_event where matter = ${c.matter} and kind = 'evidence' and data->'evidence'->>'id' = ${`E${id}`} limit 1`;
  if (!announced) {
    const [evidence] = await evidenceOf(c.db, c.org, c.person, [id]);
    if (evidence) await emit(c.db, c.org, c.matter, { kind: "evidence", evidence });
  }
  return `E${id}`;
}
