// DOCX: headings from paragraph styles, numbering, tracked changes, comments, footnotes, GFM tables,
// checkboxes and embedded images as <figure> (docs/design.md, section 4). No <pb>: Word has no fixed pages.
import { DOMParser, type Element } from "@xmldom/xmldom";
import { strFromU8, unzipSync } from "fflate";
import sharp from "sharp";
import { mimeOf, partName, type Engine, type Part } from "../engine.ts";
import { describeFigure } from "../figures.ts";

export const docxEngine: Engine = {
  name: "docx",
  accepts: (ext) => ext === "docx",
  async translate({ bytes, progress }) {
    const doc = new DocxReader(unzipSync(bytes));
    const blocks = doc.body();
    if (doc.figures.length) await progress("figures", `${doc.figures.length} imagens`);
    const figures = await mapLimit(doc.figures, 4, (f) => figureBlock(f));
    const markdown = blocks.join("\n\n").replace(/\u0000FIG(\d+)\u0000/g, (_, i: string) => figures[Number(i)]!);
    return { markdown, parts: doc.parts, words: [], pageImages: [], pages: null, children: [] };
  },
};

type Token = { kind: "text"; text: string; bold: boolean; italic: boolean } | { kind: "raw"; text: string };
type Figure = { part: Part; nearbyText: string };
type Level = { start: number; format: string; text: string };

const IMAGE_FORMATS = new Set(["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp"]);

class DocxReader {
  parts: Part[] = [];
  figures: Figure[] = [];
  private styles = new Map<string, Element>();
  private defaultStyle: string | null = null;
  private abstractOf = new Map<string, string>();
  private levels = new Map<string, Level[]>();
  private counters = new Map<string, (number | undefined)[]>();
  private rels = new Map<string, string>();
  private comments = new Map<string, Element>();
  private footnotes = new Map<string, Element>();
  private endnotes = new Map<string, Element>();
  private commentNo = new Map<string, number>();
  private openComments = new Set<string>();
  private pendingNotes: string[] = [];
  private emittedNotes = new Set<string>();
  private pendingFigures: number[] = [];
  private footnoteNo = 0;
  private endnoteNo = 0;
  private lastText = "";
  /** Inside comment or footnote text: comment ranges and images are not tracked there. */
  private nested = 0;

  constructor(private files: Record<string, Uint8Array>) {
    for (const s of children(this.xml("word/styles.xml"), "style")) {
      if (attr(s, "type") !== "paragraph") continue;
      const id = attr(s, "styleId");
      if (!id) continue;
      this.styles.set(id, s);
      if (["1", "true", "on"].includes(attr(s, "default") ?? "")) this.defaultStyle = id;
    }
    const numbering = this.xml("word/numbering.xml");
    for (const a of children(numbering, "abstractNum")) {
      const levels: Level[] = [];
      for (const l of children(a, "lvl")) {
        levels[Number(attr(l, "ilvl") ?? 0)] = {
          start: Number(val(child(l, "start")) ?? 1),
          format: val(child(l, "numFmt")) ?? "decimal",
          text: val(child(l, "lvlText")) ?? "",
        };
      }
      this.levels.set(attr(a, "abstractNumId") ?? "", levels);
    }
    for (const n of children(numbering, "num")) this.abstractOf.set(attr(n, "numId") ?? "", val(child(n, "abstractNumId")) ?? "");
    for (const r of children(this.xml("word/_rels/document.xml.rels"), "Relationship")) {
      if (attr(r, "TargetMode") === "External") continue;
      const target = attr(r, "Target") ?? "";
      this.rels.set(attr(r, "Id") ?? "", target.startsWith("/") ? target.slice(1) : `word/${target}`);
    }
    for (const c of children(this.xml("word/comments.xml"), "comment")) this.comments.set(attr(c, "id") ?? "", c);
    for (const f of children(this.xml("word/footnotes.xml"), "footnote")) this.footnotes.set(attr(f, "id") ?? "", f);
    for (const e of children(this.xml("word/endnotes.xml"), "endnote")) this.endnotes.set(attr(e, "id") ?? "", e);
  }

  body(): string[] {
    const body = child(this.xml("word/document.xml"), "body");
    if (!body) throw new Error("DOCX sem word/document.xml");
    return this.blocks(body);
  }

  private xml(path: string): Element | null {
    const bytes = this.files[path];
    if (!bytes) return null;
    return new DOMParser().parseFromString(strFromU8(bytes), "text/xml").documentElement as Element | null;
  }

  private blocks(container: Element): string[] {
    const out: string[] = [];
    for (const el of elements(container)) {
      const name = el.localName;
      if (name === "p") {
        const text = this.paragraph(el, false);
        if (text) out.push(text);
      } else if (name === "tbl") {
        const table = this.table(el);
        if (table) out.push(table);
      } else if (name === "sdt") {
        const content = child(el, "sdtContent");
        if (content) out.push(...this.blocks(content));
        continue;
      } else continue;
      out.push(...this.flush());
    }
    return out;
  }

  // Comment notes and figures go after the paragraph (or table) they came from, as blocks of their own.
  private flush(): string[] {
    const out = this.pendingNotes.map((id) => this.commentNote(id));
    out.push(...this.pendingFigures.map((i) => `\u0000FIG${i}\u0000`));
    this.pendingNotes = [];
    this.pendingFigures = [];
    return out;
  }

  private paragraph(p: Element, inTable: boolean): string {
    const pPr = child(p, "pPr");
    const style = this.style(val(child(pPr, "pStyle")) ?? this.defaultStyle);
    const outline = val(child(pPr, "outlineLvl"));
    const level = inTable ? 0 : outline !== null ? headingFromOutline(outline) : style.level;
    const tokens: Token[] = [];
    if (!this.nested) for (const id of this.openComments) tokens.push(raw(`<seg prev="#c${this.commentNo.get(id)}">`));
    this.inline(p, tokens);
    if (!this.nested) for (const _ of this.openComments) tokens.push(raw("</seg>"));
    // Headings carry no emphasis: titles are cleaned of it anyway.
    if (level) for (const t of tokens) if (t.kind === "text") t.bold = t.italic = false;
    let text = render(tokens).trim();
    const numPr = child(pPr, "numPr") ?? style.numPr;
    const number = numPr ? this.number(numPr) : "";
    if (!text && !number) return "";
    if (!number) text = text.replace(/^(#|>|[-+] )/, "\\$1");
    if (!this.nested) this.lastText = plain(text) || this.lastText;
    const line = number ? `${number} ${text}`.trim() : text;
    return level ? `${"#".repeat(level)} ${line}` : line;
  }

  private style(id: string | null, seen = new Set<string>()): { level: number; numPr: Element | null } {
    const s = id ? this.styles.get(id) : undefined;
    if (!s || seen.has(id!)) return { level: 0, numPr: null };
    seen.add(id!);
    const pPr = child(s, "pPr");
    const base = this.style(val(child(s, "basedOn")), seen);
    const name = (val(child(s, "name")) ?? "").toLowerCase();
    const heading = /^heading (\d)$/.exec(name);
    const outline = val(child(pPr, "outlineLvl"));
    const level = name === "title" ? 1 : heading ? Math.min(6, Number(heading[1])) : outline !== null ? headingFromOutline(outline) : base.level;
    return { level, numPr: child(pPr, "numPr") ?? base.numPr };
  }

  // The automatic number Word shows before a list paragraph ("9.1.", "a)", or "-" for bullets).
  private number(numPr: Element): string {
    const numId = val(child(numPr, "numId")) ?? "0";
    const abstract = this.abstractOf.get(numId);
    const levels = abstract === undefined ? undefined : this.levels.get(abstract);
    if (numId === "0" || !levels) return "";
    const ilvl = Number(val(child(numPr, "ilvl")) ?? 0);
    const level = levels[ilvl];
    if (!level) return "";
    if (level.format === "bullet") return "-";
    const counts = this.counters.get(abstract!) ?? [];
    this.counters.set(abstract!, counts);
    counts[ilvl] = counts[ilvl] === undefined ? level.start : counts[ilvl]! + 1;
    counts.length = ilvl + 1;
    if (level.format === "none") return "";
    return level.text.replace(/%(\d)/g, (_, k: string) => {
      const l = levels[Number(k) - 1];
      return l ? formatNumber(counts[Number(k) - 1] ?? l.start, l.format) : "";
    });
  }

  private inline(el: Element, out: Token[]) {
    for (const c of elements(el)) {
      switch (c.localName) {
        case "r":
          this.run(c, out);
          break;
        case "ins":
        case "moveTo":
          out.push(raw(`<add${change(c)}>`));
          this.inline(c, out);
          out.push(raw("</add>"));
          break;
        case "del":
        case "moveFrom":
          out.push(raw(`<del${change(c)}>`));
          this.inline(c, out);
          out.push(raw("</del>"));
          break;
        case "sdt": {
          const box = child(child(c, "sdtPr"), "checkbox");
          if (box) out.push(text(["1", "true"].includes(val(child(box, "checked")) ?? "0") ? "☒" : "☐"));
          else this.inline(child(c, "sdtContent") ?? c, out);
          break;
        }
        case "commentRangeStart": {
          if (this.nested) break;
          const id = attr(c, "id") ?? "";
          this.openComments.add(id);
          out.push(raw(`<seg xml:id="c${this.comment(id)}">`));
          break;
        }
        case "commentRangeEnd": {
          if (this.nested) break;
          const id = attr(c, "id") ?? "";
          if (this.openComments.delete(id)) out.push(raw("</seg>"));
          this.queueNote(id);
          break;
        }
        case "hyperlink":
        case "smartTag":
        case "customXml":
        case "fldSimple":
        case "sdtContent":
          this.inline(c, out);
          break;
      }
    }
  }

  private run(r: Element, out: Token[]) {
    const rPr = child(r, "rPr");
    if (on(child(rPr, "vanish"))) return;
    const bold = on(child(rPr, "b"));
    const italic = on(child(rPr, "i"));
    for (const c of elements(r)) {
      switch (c.localName) {
        case "t":
        case "delText":
          out.push({ kind: "text", text: (c.textContent ?? "").replace(/☑/g, "☒"), bold, italic });
          break;
        case "tab":
          out.push({ kind: "text", text: " ", bold, italic });
          break;
        case "br":
        case "cr":
          if (attr(c, "type") !== "page" && attr(c, "type") !== "column") out.push(raw("<br>"));
          break;
        case "noBreakHyphen":
          out.push(text("-"));
          break;
        case "sym":
          out.push(text(symbol(attr(c, "char") ?? "")));
          break;
        case "footnoteReference":
          out.push(raw(`<note place="bottom" n="${++this.footnoteNo}">${this.noteText(this.footnotes.get(attr(c, "id") ?? ""))}</note>`));
          break;
        case "endnoteReference":
          out.push(raw(`<note place="end" n="${++this.endnoteNo}">${this.noteText(this.endnotes.get(attr(c, "id") ?? ""))}</note>`));
          break;
        case "commentReference":
          if (!this.nested) this.queueNote(attr(c, "id") ?? "");
          break;
        case "drawing":
        case "pict":
        case "object":
          if (!this.nested) this.image(c);
          break;
      }
    }
  }

  private comment(id: string): number {
    if (!this.commentNo.has(id)) this.commentNo.set(id, this.commentNo.size + 1);
    return this.commentNo.get(id)!;
  }

  private queueNote(id: string) {
    if (this.emittedNotes.has(id) || !this.comments.has(id)) return;
    this.comment(id);
    this.emittedNotes.add(id);
    this.pendingNotes.push(id);
  }

  private commentNote(id: string): string {
    const c = this.comments.get(id)!;
    return `<note type="comment" target="#c${this.commentNo.get(id)}"${change(c)}>${this.noteText(c)}</note>`;
  }

  // Comment and footnote bodies: their paragraphs, inline, joined by <br>.
  private noteText(el: Element | undefined): string {
    if (!el) return "";
    this.nested++;
    try {
      return [...el.getElementsByTagNameNS(W, "p")].map((p) => this.paragraph(p as Element, true)).filter(Boolean).join("<br>");
    } finally {
      this.nested--;
    }
  }

  private image(el: Element) {
    const ids = [...el.getElementsByTagName("*")]
      .filter((e) => e.localName === "blip" || e.localName === "imagedata")
      .map((e) => attr(e as Element, "embed") ?? attr(e as Element, "id"))
      .filter((id): id is string => !!id);
    for (const id of ids) {
      const path = this.rels.get(id);
      const bytes = path ? this.files[path] : undefined;
      if (!path || !bytes) continue;
      const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
      const part = { name: partName(bytes, ext), bytes, mime: mimeOf(ext) === "application/octet-stream" ? `image/${ext}` : mimeOf(ext) };
      if (!this.parts.some((p) => p.name === part.name)) this.parts.push(part);
      this.pendingFigures.push(this.figures.push({ part, nearbyText: this.lastText.slice(0, 500) }) - 1);
    }
  }

  private table(tbl: Element): string {
    const rows: string[][] = [];
    for (const tr of children(tbl, "tr")) {
      const row: string[] = [];
      for (const tc of children(tr, "tc")) {
        const tcPr = child(tc, "tcPr");
        const merged = child(tcPr, "vMerge");
        const content = merged && attr(merged, "val") !== "restart" ? "" : this.cell(tc);
        row.push(content);
        for (let i = 1; i < Number(val(child(tcPr, "gridSpan")) ?? 1); i++) row.push("");
      }
      rows.push(row);
    }
    const width = Math.max(0, ...rows.map((r) => r.length));
    if (!width) return "";
    const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ")} |`;
    return [line(rows[0]!), line(Array(width).fill("---")), ...rows.slice(1).map(line)].join("\n");
  }

  private cell(tc: Element): string {
    const lines: string[] = [];
    for (const el of elements(tc)) {
      if (el.localName === "p") lines.push(this.paragraph(el, true));
      else if (el.localName === "tbl") lines.push(...children(el, "tr").map((tr) => children(tr, "tc").map((c) => this.cell(c)).join(" ")));
      else if (el.localName === "sdt") lines.push(...elements(child(el, "sdtContent")).filter((p) => p.localName === "p").map((p) => this.paragraph(p, true)));
    }
    return lines.filter(Boolean).join("<br>");
  }
}

async function figureBlock({ part, nearbyText }: Figure): Promise<string> {
  const facs = `files/${part.name}`;
  let figure = { type: "other" as string, description: "", stamp: null as { type: string; text: string } | null };
  try {
    const ext = part.name.slice(part.name.lastIndexOf(".") + 1);
    // Vector formats (EMF/WMF) cannot be shown to the model; they stay undescribed.
    if (IMAGE_FORMATS.has(ext)) {
      const png = ext === "png" ? part.bytes : new Uint8Array(await sharp(part.bytes).png().toBuffer());
      figure = await describeFigure(png, { nearbyText });
    }
  } catch (err) {
    console.warn(`describeFigure failed for ${facs}:`, err instanceof Error ? err.message : err);
  }
  if (figure.stamp) return `<stamp type="${figure.stamp.type}" facs="${facs}">${escapeXml(figure.stamp.text)}</stamp>`;
  return `<figure type="${figure.type}" facs="${facs}"><figDesc>${escapeXml(figure.description)}</figDesc></figure>`;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function elements(el: Element | null | undefined): Element[] {
  if (!el) return [];
  const out: Element[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) out.push(n as Element);
  return out;
}

function child(el: Element | null | undefined, name: string): Element | null {
  return elements(el).find((c) => c.localName === name) ?? null;
}

function children(el: Element | null | undefined, name: string): Element[] {
  return elements(el).filter((c) => c.localName === name);
}

// Attributes by local name: generators differ in the prefixes they bind (w:, w14:, r:).
function attr(el: Element | null | undefined, name: string): string | null {
  if (!el) return null;
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes.item(i)!;
    if (a.localName === name || a.name === name) return a.value;
  }
  return null;
}

function val(el: Element | null | undefined): string | null {
  return attr(el, "val");
}

function on(el: Element | null): boolean {
  return !!el && !["0", "false", "off", "none"].includes(val(el) ?? "");
}

function headingFromOutline(level: string): number {
  const n = Number(level);
  return n >= 0 && n < 9 ? Math.min(6, n + 1) : 0;
}

function change(el: Element): string {
  const resp = attr(el, "author");
  const when = attr(el, "date");
  return `${resp ? ` resp="${escapeXml(resp)}"` : ""}${when ? ` when="${escapeXml(when)}"` : ""}`;
}

// Wingdings/Webdings box glyphs used for checkboxes, and the Unicode ones Word inserts directly.
const CHECKED = new Set(["F0FE", "F0FD", "F078", "00FE", "00FD", "0078", "2612", "2611"]);
const UNCHECKED = new Set(["F0A8", "F06F", "F071", "00A8", "006F", "0071", "2610"]);
function symbol(code: string): string {
  const hex = code.toUpperCase().padStart(4, "0");
  if (CHECKED.has(hex)) return "☒";
  if (UNCHECKED.has(hex)) return "☐";
  const n = parseInt(hex, 16);
  return Number.isNaN(n) || (n >= 0xf000 && n <= 0xf0ff) ? "" : String.fromCodePoint(n);
}

function formatNumber(n: number, format: string): string {
  switch (format) {
    case "decimalZero":
      return String(n).padStart(2, "0");
    case "lowerLetter":
      return letters(n);
    case "upperLetter":
      return letters(n).toUpperCase();
    case "lowerRoman":
      return roman(n).toLowerCase();
    case "upperRoman":
      return roman(n);
    default:
      return String(n);
  }
}

function letters(n: number): string {
  // Word repeats the letter past z: aa, bb…
  return String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1);
}

function roman(n: number): string {
  const table: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, s] of table) while (n >= v) (out += s), (n -= v);
  return out;
}

function raw(text: string): Token {
  return { kind: "raw", text };
}

function text(t: string): Token {
  return { kind: "text", text: t, bold: false, italic: false };
}

// Text tokens are escaped so Word's characters never read as Markdown; adjacent runs with the same
// emphasis are merged so a word split across runs keeps a single pair of markers.
function render(tokens: Token[]): string {
  let out = "";
  for (let i = 0; i < tokens.length; ) {
    const t = tokens[i]!;
    if (t.kind === "raw") {
      out += t.text;
      i++;
      continue;
    }
    let s = "";
    while (i < tokens.length) {
      const u = tokens[i]!;
      if (u.kind !== "text" || u.bold !== t.bold || u.italic !== t.italic) break;
      s += u.text;
      i++;
    }
    s = escapeMarkdown(s);
    const mark = t.bold && t.italic ? "***" : t.bold ? "**" : t.italic ? "*" : "";
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s)!;
    out += mark && m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : s;
  }
  return out.replace(/[ \t]+/g, " ");
}

function escapeMarkdown(s: string): string {
  return s.replace(/[\\`*_<|[\]]/g, "\\$&");
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

function plain(markdown: string): string {
  return markdown.replace(/<[^>]*>/g, " ").replace(/\\(.)/g, "$1").replace(/[*#]/g, "").replace(/\s+/g, " ").trim();
}
