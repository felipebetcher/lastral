// Finding a quote: literally in a section's text (whitespace-insensitive, then also ignoring
// Markdown emphasis, tags and typographic variants of quotes and dashes), and on the page among the
// words Textract read, to draw its boxes.
import type { Box } from "../../api-types.ts";

type Mapped = { text: string; at: number[] };

/** `text` with whitespace runs collapsed, each kept char mapped to its index in the original. */
function collapse(src: string, loose: boolean): Mapped {
  let out = "";
  const at: number[] = [];
  let space = false;
  for (let i = 0; i < src.length; i++) {
    let ch = src[i]!;
    if (loose) {
      if (ch === "<") {
        const close = src.indexOf(">", i);
        if (close > 0 && /^<\/?[a-zA-Z][^<>]*>$/.test(src.slice(i, close + 1))) {
          i = close;
          continue;
        }
      }
      if (ch === "*" || ch === "\\" || (ch === "_" && (src[i + 1] === "_" || src[i - 1] === "_"))) continue;
      ch = ch.replace(/[–—‐‑]/, "-").replace(/[“”«»]/, '"').replace(/[‘’]/, "'");
    }
    if (/\s/.test(ch)) {
      space = out.length > 0;
      continue;
    }
    if (space) {
      out += " ";
      at.push(i);
      space = false;
    }
    out += ch;
    at.push(i);
  }
  return { text: out, at };
}

/** Where `quote` stands in `text` (original indices), or null. */
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  for (const loose of [false, true]) {
    const t = collapse(text, loose);
    const q = collapse(quote, loose).text;
    if (!q) return null;
    const i = t.text.indexOf(q);
    if (i >= 0) return { start: t.at[i]!, end: t.at[i + q.length - 1]! + 1 };
  }
  return null;
}

export const normalizeQuote = (quote: string) => quote.replace(/\s+/g, " ").trim();

/** The pages a span of a section's text lies on, from the page in effect at its start and the `<pb>` inside it. */
export function pagesOf(text: string, span: { start: number; end: number }, sectionPages: number[]): number[] {
  let page = sectionPages[0] ?? null;
  const pages = new Set<number>();
  const pb = /<pb\b[^>]*\bn="(\d+)"/g;
  for (let m = pb.exec(text); m; m = pb.exec(text)) {
    if (m.index >= span.end) break;
    if (m.index < span.start) page = Number(m[1]);
    else {
      if (page !== null) pages.add(page);
      page = Number(m[1]);
    }
  }
  if (page !== null) pages.add(page);
  return [...pages].sort((a, b) => a - b);
}

/** The line of `text` sharing the most words with `quote`, for the error that says a quote is not there. */
export function closestLine(text: string, quote: string): { n: number; line: string } | null {
  const want = new Set(tokens(quote));
  let best: { n: number; line: string; score: number } | null = null;
  text.split("\n").forEach((line, i) => {
    const have = tokens(line);
    if (!have.length) return;
    const score = have.filter((t) => want.has(t)).length / Math.max(want.size, 1);
    if (!best || score > best.score) best = { n: i + 1, line: line.trim(), score };
  });
  const b = best as { n: number; line: string; score: number } | null;
  return b && b.score > 0 ? { n: b.n, line: b.line.length > 240 ? `${b.line.slice(0, 240)}…` : b.line } : null;
}

/** Comparable word tokens: tags and punctuation dropped, lowercase. */
export function tokens(text: string): string[] {
  return text
    .replace(/<[^>]*>/g, " ")
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
}

export type PageWord = { page: number; seq: number; text: string; box: number[] };

/**
 * The boxes of a quote among the words of its pages: the exact word sequence when it is there,
 * else the window that shares the most words with it (`exact: false`); none below 60 %.
 */
export function locate(words: PageWord[], quote: string): { boxes: { page: number; box: Box }[]; exact: boolean } | null {
  const want = tokens(quote);
  if (!want.length || !words.length) return null;
  // One token per word row; a row with only punctuation keeps no token but stays out of the sequence.
  const seq = words.flatMap((w) => tokens(w.text).map((t) => ({ t, w })));
  const n = want.length;
  for (let i = 0; i + n <= seq.length; i++) {
    let ok = true;
    for (let k = 0; k < n && ok; k++) ok = seq[i + k]!.t === want[k];
    if (ok) return { boxes: merge(seq.slice(i, i + n).map((x) => x.w)), exact: true };
  }
  const bag = new Map<string, number>();
  for (const t of want) bag.set(t, (bag.get(t) ?? 0) + 1);
  let best = { i: -1, score: 0 };
  for (let i = 0; i + Math.min(n, seq.length) <= seq.length; i++) {
    const left = new Map(bag);
    let score = 0;
    for (let k = i; k < Math.min(i + n, seq.length); k++) {
      const c = left.get(seq[k]!.t) ?? 0;
      if (c > 0) {
        score++;
        left.set(seq[k]!.t, c - 1);
      }
    }
    if (score > best.score) best = { i, score };
  }
  if (best.i < 0 || best.score / n < 0.6) return null;
  return { boxes: merge(seq.slice(best.i, best.i + n).map((x) => x.w)), exact: false };
}

/** Consecutive words on the same line of a page joined into one box. */
export function merge(words: PageWord[]): { page: number; box: Box }[] {
  const out: { page: number; box: Box }[] = [];
  const unique = words.filter((w, i) => words.indexOf(w) === i);
  for (const w of unique) {
    const [l, t, wd, h] = w.box as Box;
    const last = out.at(-1);
    if (last && last.page === w.page) {
      const [ll, lt, lw, lh] = last.box;
      if (Math.abs(lt - t) < Math.max(lh, h) / 2 && l >= ll) {
        const right = Math.max(ll + lw, l + wd);
        const top = Math.min(lt, t);
        const bottom = Math.max(lt + lh, t + h);
        last.box = [ll, top, right - ll, bottom - top];
        continue;
      }
    }
    out.push({ page: w.page, box: [l, t, wd, h] });
  }
  return out;
}
