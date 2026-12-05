// PDFs and scanned images: Textract LAYOUT/TABLES/SIGNATURES mapped to the notation
// (docs/design.md, section 4). `layout` and `toMarkdown` are pure, so a saved Textract response
// can be mapped again without AWS; `translate` adds the renders, crops and figure descriptions.
import type { Block } from "@aws-sdk/client-textract";
import sharp from "sharp";
import { partName, type Engine, type FigureType, type Part, type Word } from "../engine.ts";
import { describeFigure, type Figure } from "../figures.ts";
import { coloredInk, crop, renderPages, type Box } from "../render.ts";
import { analyze, type Analysis } from "../textract.ts";

/** Words read with less confidence than this become <unclear cert="low">. */
export const UNCLEAR_BELOW = 80;

/** A word; `para`: it opens a new paragraph inside its block (a numbered clause). */
type Token = { id: string; text: string; low: boolean; hand: boolean; para?: boolean };
type Cell = { tokens: Token[]; header: boolean; rowspan: number; colspan: number };

export type Item =
  | { kind: "heading"; level: 1 | 2; tokens: Token[] }
  | { kind: "fw"; type: "header" | "footer" | "pageNum"; tokens: Token[] }
  /** `tilted`: its lines run at an angle to the page's, as a stamp's do. */
  | { kind: "text"; id: string; box: Box; tokens: Token[]; tilted: boolean }
  | { kind: "table"; id: string; box: Box; rows: Cell[][] }
  | { kind: "figure"; id: string; box: Box; hint: FigureType | undefined; tokens: Token[] };

export type Layout = { pages: Item[][]; words: Word[] };

export type Assets = {
  /** Name of each page's facsimile ("<hash12>.pdf", or the image itself), in order. */
  facs: string[];
  /** Crop name by item id, for tables, figures and stamps. */
  crops: Map<string, string>;
  /** Figure description by item id, for figures and the text blocks that may be stamps. */
  figures: Map<string, Figure>;
};

// ---------------------------------------------------------------------------------------------
// Textract blocks → items in reading order

const boxOf = (b: Block): Box => {
  const g = b.Geometry?.BoundingBox;
  return [g?.Left ?? 0, g?.Top ?? 0, g?.Width ?? 0, g?.Height ?? 0];
};

function intersection(a: Box, b: Box): number {
  const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
  return w > 0 && h > 0 ? w * h : 0;
}
const area = (a: Box) => a[2] * a[3];

/** Slope (normalized dy/dx) of a line, from its words' centers; null if too short to tell. */
function slope(words: Block[]): number | null {
  if (words.length < 3) return null;
  const pts = words.map((w) => {
    const [l, t, wd, h] = boxOf(w);
    return [l + wd / 2, t + h / 2] as const;
  });
  const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  let num = 0, den = 0;
  for (const [x, y] of pts) {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  }
  return den > 0 ? num / den : null;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

// A line opening a numbered clause or item ("9.2. ", "a) ", "§ 1º"), which Textract may leave in the
// same block as the clause before it.
const CLAUSE = /^(\d+(\.\d+)*[.)]|[a-z]\)|§ ?\d+\S*)\s/;

// A tilt beyond this (≈2.5° on a portrait A4 page) sets a block apart from the page's text.
const TILT = 0.03;

export function layout(analysis: Analysis): Layout {
  const byId = new Map(analysis.blocks.map((b) => [b.Id!, b]));
  const kids = (b: Block, type = "CHILD") =>
    (b.Relationships ?? []).filter((r) => r.Type === type).flatMap((r) => r.Ids ?? []).map((id) => byId.get(id)!).filter(Boolean);
  const token = (w: Block): Token => ({
    id: w.Id!,
    text: w.Text ?? "",
    // Punctuation alone is often read with low confidence and marking it says nothing useful.
    low: (w.Confidence ?? 100) < UNCLEAR_BELOW && /[\p{L}\p{N}]/u.test(w.Text ?? ""),
    hand: w.TextType === "HANDWRITING",
  });
  const lineWords = (line: Block) => kids(line).filter((w) => w.BlockType === "WORD");
  // A cell holds words and, for a checkbox, a selection element.
  const cellTokens = (cell: Block) =>
    kids(cell).flatMap((c): Token[] =>
      c.BlockType === "WORD"
        ? [token(c)]
        : c.BlockType === "SELECTION_ELEMENT"
          ? [{ id: c.Id!, text: c.SelectionStatus === "SELECTED" ? "☒" : "☐", low: false, hand: false }]
          : [],
    );

  const pages: Item[][] = [];
  const words: Word[] = [];
  for (let n = 1; n <= analysis.pages; n++) {
    const onPage = analysis.blocks.filter((b) => (b.Page ?? 1) === n);
    const page = onPage.find((b) => b.BlockType === "PAGE");
    const children = page ? kids(page) : onPage;
    const lines = onPage.filter((b) => b.BlockType === "LINE");
    const pageSlope = median(lines.map((l) => slope(lineWords(l))).filter((s): s is number => s !== null)) ?? 0;
    const usedLines = new Set<string>();
    const done = new Set<string>();
    const tables = onPage.filter((b) => b.BlockType === "TABLE");
    const usedTables = new Set<string>();

    const linesOf = (b: Block) => {
      const ls = kids(b).filter((c) => c.BlockType === "LINE");
      for (const l of ls) usedLines.add(l.Id!);
      return ls;
    };
    const tokensOf = (ls: Block[]) =>
      ls.flatMap((l, i) => {
        const tokens = lineWords(l).map(token);
        if (i > 0 && tokens[0] && CLAUSE.test(l.Text ?? "") && /[.;:]$/.test(ls[i - 1]!.Text ?? "")) tokens[0].para = true;
        return tokens;
      });
    /** The words of some lines in reading order, and whether they run tilted. */
    const read = (ls: Block[]) => {
      for (const l of ls) usedLines.add(l.Id!);
      const tilt = median(ls.map((l) => slope(lineWords(l))).filter((s): s is number => s !== null));
      const tilted = tilt !== null && Math.abs(tilt - pageSlope) > TILT;
      return { tokens: tilted ? reorder(ls.flatMap(lineWords), tilt) : tokensOf(ls), tilted };
    };
    const text = (b: Block, ls = linesOf(b)) => ({ kind: "text" as const, id: b.Id!, box: boxOf(b), ...read(ls) });
    function reorder(ws: Block[], s: number): Token[] {
      // Undo the tilt (a shear, enough for small angles), then rebuild the lines: Textract's own
      // lines on tilted text mix words of neighboring lines.
      const placed = ws.map((w) => {
        const [l, t, wd, h] = boxOf(w);
        const x = l + wd / 2;
        return { w, x, y: t + h / 2 - s * x, h };
      });
      const gap = (median(placed.map((p) => p.h)) ?? 0) * 0.5;
      placed.sort((a, b) => a.y - b.y);
      const rows: (typeof placed)[] = [];
      for (const p of placed) {
        const row = rows.at(-1);
        if (row && p.y - row.at(-1)!.y <= gap) row.push(p);
        else rows.push([p]);
      }
      return rows.flatMap((row) => row.sort((a, b) => a.x - b.x).map((p) => token(p.w)));
    }

    const items: Item[] = [];
    for (const b of children) {
      if (done.has(b.Id!)) continue;
      done.add(b.Id!);
      switch (b.BlockType) {
        case "LAYOUT_TITLE":
        case "LAYOUT_SECTION_HEADER":
          items.push({ kind: "heading", level: b.BlockType === "LAYOUT_TITLE" ? 1 : 2, tokens: tokensOf(linesOf(b)) });
          break;
        case "LAYOUT_HEADER":
        case "LAYOUT_FOOTER":
        case "LAYOUT_PAGE_NUMBER": {
          const type = b.BlockType === "LAYOUT_HEADER" ? "header" : b.BlockType === "LAYOUT_FOOTER" ? "footer" : "pageNum";
          items.push({ kind: "fw", type, tokens: tokensOf(linesOf(b)) });
          break;
        }
        case "LAYOUT_TEXT":
          items.push(text(b));
          break;
        case "LAYOUT_LIST":
          // Each item is a LAYOUT_TEXT, often also listed on its own right after the list.
          for (const c of kids(b)) {
            if (done.has(c.Id!)) continue;
            done.add(c.Id!);
            items.push(c.BlockType === "LINE" ? text(c, [c]) : text(c));
          }
          break;
        case "LAYOUT_KEY_VALUE":
          // One pair per line.
          for (const l of linesOf(b)) items.push(text(l, [l]));
          break;
        case "LAYOUT_TABLE": {
          const box = boxOf(b);
          const ls = linesOf(b);
          const table = tables
            .filter((t) => !usedTables.has(t.Id!))
            .map((t) => ({ t, overlap: intersection(box, boxOf(t)) / Math.max(area(box), area(boxOf(t))) }))
            .sort((a, z) => z.overlap - a.overlap)[0];
          if (table && table.overlap > 0.3) {
            usedTables.add(table.t.Id!);
            items.push({ kind: "table", id: b.Id!, box, rows: rowsOf(table.t) });
          } else {
            items.push(text(b, ls));
          }
          break;
        }
        case "LAYOUT_FIGURE":
          items.push({ kind: "figure", id: b.Id!, box: boxOf(b), hint: undefined, tokens: read(linesOf(b)).tokens });
          break;
      }
    }

    function rowsOf(table: Block): Cell[][] {
      const cells = kids(table).filter((c) => c.BlockType === "CELL");
      const merged = kids(table, "MERGED_CELL");
      const covered = new Set<string>();
      const grid = new Map<string, Cell>();
      const key = (r: number, c: number) => `${r}:${c}`;
      for (const m of merged) {
        const parts = kids(m).filter((c) => c.BlockType === "CELL");
        for (const p of parts) covered.add(key(p.RowIndex!, p.ColumnIndex!));
        grid.set(key(m.RowIndex!, m.ColumnIndex!), {
          tokens: parts.flatMap(cellTokens),
          header: [m, ...parts].some((x) => x.EntityTypes?.includes("COLUMN_HEADER")),
          rowspan: m.RowSpan ?? 1,
          colspan: m.ColumnSpan ?? 1,
        });
      }
      for (const c of cells) {
        const k = key(c.RowIndex!, c.ColumnIndex!);
        if (covered.has(k)) continue;
        grid.set(k, {
          tokens: cellTokens(c),
          header: !!c.EntityTypes?.includes("COLUMN_HEADER"),
          rowspan: 1,
          colspan: 1,
        });
      }
      const rowCount = Math.max(0, ...cells.map((c) => c.RowIndex ?? 0));
      const colCount = Math.max(0, ...cells.map((c) => c.ColumnIndex ?? 0));
      const rows: Cell[][] = [];
      for (let r = 1; r <= rowCount; r++) {
        const row: Cell[] = [];
        for (let c = 1; c <= colCount; c++) {
          const cell = grid.get(key(r, c));
          if (cell) row.push(cell);
        }
        rows.push(row);
      }
      return rows;
    }

    // Where a block that is not in Textract's reading order goes: before the block it overlaps,
    // else before the first block that starts below it.
    const place = (item: Item & { box: Box }) => {
      const center = item.box[1] + item.box[3] / 2;
      let at = items.findIndex((i) => "box" in i && intersection(i.box, item.box) > 0.3 * area(item.box));
      if (at < 0) at = items.findIndex((i) => "box" in i && i.box[1] > center);
      if (at < 0) items.push(item);
      else items.splice(at, 0, item);
    };

    // A signature inside a figure is that figure, not a second one.
    for (const s of onPage.filter((b) => b.BlockType === "SIGNATURE")) {
      const box = boxOf(s);
      const figure = items.find((i) => i.kind === "figure" && intersection(i.box, box) > 0.5 * area(box));
      if (figure?.kind === "figure") figure.hint = "signature";
      else place({ kind: "figure", id: s.Id!, box, hint: "signature", tokens: [] });
    }
    for (const l of lines) if (!usedLines.has(l.Id!)) place(text(l, [l]));

    // Textract also reads a signature's strokes as a word or two ("VEWEV"): that is not text.
    const signatures = items.flatMap((i) => (i.kind === "figure" && i.hint === "signature" ? [i.box] : []));
    for (let k = items.length - 1; k >= 0; k--) {
      const i = items[k]!;
      if (i.kind === "text" && i.tokens.length <= 3 && signatures.some((s) => intersection(s, i.box) > 0.4 * area(i.box))) {
        items.splice(k, 1);
      }
    }
    // A stamp's lines come back as separate tilted blocks, one under the other: one stamp, one crop.
    for (let k = items.length - 1; k > 0; k--) {
      const [a, b] = [items[k - 1]!, items[k]!];
      if (a.kind !== "text" || b.kind !== "text" || !a.tilted || !b.tilted) continue;
      const gap = b.box[1] - (a.box[1] + a.box[3]);
      const sideBySide = Math.min(a.box[0] + a.box[2], b.box[0] + b.box[2]) > Math.max(a.box[0], b.box[0]);
      if (gap > 0.03 || !sideBySide) continue;
      const left = Math.min(a.box[0], b.box[0]);
      const top = Math.min(a.box[1], b.box[1]);
      const box: Box = [
        left,
        top,
        Math.max(a.box[0] + a.box[2], b.box[0] + b.box[2]) - left,
        Math.max(a.box[1] + a.box[3], b.box[1] + b.box[3]) - top,
      ];
      items.splice(k - 1, 2, { ...a, box, tokens: [...a.tokens, ...b.tokens] });
    }

    // Words in the order the transcription shows them, then any Textract left out of the layout.
    const order: string[] = [];
    for (const i of items) {
      if (i.kind === "table") for (const row of i.rows) for (const c of row) order.push(...c.tokens.map((t) => t.id));
      else order.push(...i.tokens.map((t) => t.id));
    }
    const listed = new Set(order);
    for (const w of onPage) if (w.BlockType === "WORD" && !listed.has(w.Id!)) order.push(w.Id!);
    order
      .map((id) => byId.get(id)!)
      .filter((w) => w.BlockType === "WORD")
      .forEach((w, seq) => words.push({ page: n, seq, text: w.Text ?? "", box: boxOf(w) }));
    pages.push(items);
  }
  return { pages, words };
}

// ---------------------------------------------------------------------------------------------
// Items → Markdown

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Escapes what Markdown would read as syntax; `start`: the text begins a line. */
export function escapeMd(s: string, start = false): string {
  let out = s.replace(/[\\`*_[\]<>~|]/g, "\\$&");
  if (start) out = out.replace(/^[#+=-]/, "\\$&").replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2");
  return out;
}

/**
 * Words as inline text. `marks`: handwriting in <hi>, low confidence in <unclear>, adjacent ones
 * merged. `html`: inside an HTML block, where Markdown escapes would show. `start`: begins a line.
 */
function inline(tokens: Token[], opts: { marks?: boolean; html?: boolean; start?: boolean } = {}): string {
  const { marks = true, html = false, start = false } = opts;
  const hand = (t: Token) => marks && t.hand;
  const low = (t: Token) => marks && t.low;
  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    const h = hand(tokens[i]!);
    const run: string[] = [];
    while (i < tokens.length && hand(tokens[i]!) === h) {
      const l = low(tokens[i]!);
      const span: string[] = [];
      while (i < tokens.length && hand(tokens[i]!) === h && low(tokens[i]!) === l) {
        const t = tokens[i]!.text;
        // Only a bare first word starts the line; a wrapped one sits after its tag.
        span.push(html ? escapeHtml(t) : escapeMd(t, start && i === 0 && !h && !l));
        i++;
      }
      run.push(l ? `<unclear cert="low">${span.join(" ")}</unclear>` : span.join(" "));
    }
    out.push(h ? `<hi rend="handwritten">${run.join(" ")}</hi>` : run.join(" "));
  }
  return out.join(" ");
}

function paragraphs(tokens: Token[]): Token[][] {
  const out: Token[][] = [];
  for (const t of tokens) {
    if (t.para || !out.length) out.push([]);
    out.at(-1)!.push(t);
  }
  return out;
}

export function toMarkdown(doc: Layout, assets: Assets): string {
  const blocks: string[] = [];
  const file = (name: string | undefined) => (name ? ` facs="files/${name}"` : "");
  doc.pages.forEach((items, p) => {
    blocks.push(`<pb n="${p + 1}"${file(assets.facs[p])}/>`);
    for (const item of items) {
      switch (item.kind) {
        case "heading":
          if (item.tokens.length) blocks.push(`${"#".repeat(item.level)} ${inline(item.tokens, { marks: false })}`);
          break;
        case "fw":
          if (item.tokens.length) blocks.push(`<fw type="${item.type}">${inline(item.tokens, { marks: false })}</fw>`);
          break;
        case "text": {
          const stamp = assets.figures.get(item.id)?.stamp;
          if (stamp) blocks.push(`<stamp type="${stamp.type}"${file(assets.crops.get(item.id))}>${inline(item.tokens)}</stamp>`);
          else for (const para of paragraphs(item.tokens)) blocks.push(inline(para, { start: true }));
          break;
        }
        case "table": {
          const rows = item.rows.map(
            (row) =>
              `<tr>${row
                .map((c) => {
                  const tag = c.header ? "th" : "td";
                  const span = (c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : "") + (c.colspan > 1 ? ` colspan="${c.colspan}"` : "");
                  return `<${tag}${span}>${inline(c.tokens, { html: true })}</${tag}>`;
                })
                .join("")}</tr>`,
          );
          blocks.push([`<table${file(assets.crops.get(item.id))}>`, ...rows, "</table>"].join("\n"));
          break;
        }
        case "figure": {
          const figure = assets.figures.get(item.id);
          const facs = file(assets.crops.get(item.id));
          if (figure?.stamp) {
            const text = item.tokens.length ? inline(item.tokens) : escapeMd(figure.stamp.text);
            blocks.push(`<stamp type="${figure.stamp.type}"${facs}>${text}</stamp>`);
          } else {
            const type = figure?.type ?? item.hint ?? "other";
            const desc = figure?.description ?? "figura não descrita";
            blocks.push(`<figure type="${type}"${facs}><figDesc>${escapeHtml(desc)}</figDesc></figure>`);
          }
          break;
        }
      }
    }
  });
  return blocks.join("\n\n") + "\n";
}

// ---------------------------------------------------------------------------------------------
// The engine

const accepted = new Set(["pdf", "png", "jpg", "jpeg", "tif", "tiff"]);
const FIGURE_CALLS = 4;

const plainText = (tokens: Token[]) => tokens.map((t) => t.text).join(" ");

export const pdfEngine: Engine = {
  name: "pdf",
  accepts: (ext) => accepted.has(ext.toLowerCase()),

  async translate(input) {
    const ext = input.ext.toLowerCase();
    const rendered = await renderPages(input.bytes, ext, input.mime);
    const analysis = await analyze(input.key, input.progress, rendered.length);
    if (analysis.pages !== rendered.length) {
      throw new Error(`Textract leu ${analysis.pages} páginas, o arquivo tem ${rendered.length}`);
    }
    const doc = layout(analysis);

    const parts = new Map<string, Part>();
    const add = (bytes: Uint8Array, ext: string, mime: string) => {
      const name = partName(bytes, ext);
      parts.set(name, { name, bytes, mime });
      return name;
    };
    const facs = rendered.map((p) => add(p.facs.bytes, p.facs.ext, p.facs.mime));
    // The viewer shows every page: WebP keeps a page a fraction of the PNG's size.
    const pageImages = await Promise.all(rendered.map(async (p) => add(new Uint8Array(await sharp(p.png).webp({ quality: 82 }).toBuffer()), "webp", "image/webp")));

    await input.progress("crops");
    type Ask = { id: string; png: Uint8Array; hint?: FigureType; nearbyText?: string; stampOnly: boolean };
    const crops = new Map<string, string>();
    const cropBytes = new Map<string, Uint8Array>();
    const asks: Ask[] = [];
    for (const [p, items] of doc.pages.entries()) {
      const png = rendered[p]!.png;
      for (const [i, item] of items.entries()) {
        if (item.kind !== "table" && item.kind !== "figure" && item.kind !== "text") continue;
        // A text block becomes a stamp candidate when it is tilted or in colored ink.
        if (item.kind === "text" && !item.tilted && !(await coloredInk(png, item.box))) continue;
        // Textract boxes a stamp by its text: a wider margin keeps its frame.
        const bytes = await crop(png, item.box, item.kind === "table" ? 0.005 : item.kind === "text" ? 0.03 : 0.01);
        crops.set(item.id, partName(bytes, "png"));
        cropBytes.set(item.id, bytes);
        if (item.kind === "table") continue;
        const own = plainText(item.tokens);
        const around = [items[i - 1], items[i + 1]]
          .map((x) => (x && "tokens" in x ? plainText(x.tokens).slice(0, 200) : ""))
          .filter(Boolean)
          .join(" / ");
        asks.push({
          id: item.id,
          png: bytes,
          hint: item.kind === "figure" ? item.hint : undefined,
          nearbyText: own ? `inside: ${own}` : around ? `around it: ${around}` : undefined,
          stampOnly: item.kind === "text",
        });
      }
    }

    const figures = new Map<string, Figure>();
    let finished = 0;
    if (asks.length) await input.progress("figures", `figura 0 de ${asks.length}`);
    const queue = [...asks];
    await Promise.all(
      Array.from({ length: Math.min(FIGURE_CALLS, asks.length) }, async () => {
        for (let ask = queue.shift(); ask; ask = queue.shift()) {
          figures.set(ask.id, await describeFigure(ask.png, { hint: ask.hint, nearbyText: ask.nearbyText }));
          await input.progress("figures", `figura ${++finished} de ${asks.length}`);
        }
      }),
    );

    // A text block that turned out not to be a stamp stays text, and its crop is not kept.
    for (const ask of asks) {
      if (ask.stampOnly && !figures.get(ask.id)?.stamp) crops.delete(ask.id);
    }
    for (const [id, name] of crops) parts.set(name, { name, bytes: cropBytes.get(id)!, mime: "image/png" });

    return {
      markdown: toMarkdown(doc, { facs, crops, figures }),
      parts: [...parts.values()],
      words: doc.words,
      pageImages,
      pages: rendered.length,
      children: [],
    };
  },
};
