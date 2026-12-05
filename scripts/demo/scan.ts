/**
 * Scanned-looking PDFs: each page is laid out as vector text with pdf-lib, rasterized with mupdf,
 * aged with sharp (tone, noise, blur, skew) and rebuilt as an image-only PDF, so the platform must
 * OCR it like a real scan.
 */
import * as mupdf from "mupdf";
import {
  PDFDocument,
  type PDFFont,
  type PDFPage,
  StandardFonts,
  concatTransformationMatrix,
  grayscale,
  popGraphicsState,
  pushGraphicsState,
  rgb,
} from "pdf-lib";
import sharp from "sharp";
import { between, rng, type Rng } from "./rng.ts";

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 72;
const DPI = 170;
const FIXED_DATE = new Date("2026-12-04T12:00:00Z");
const INK = rgb(0.08, 0.12, 0.35);
const FOOTER = "Documento fictício para demonstração";

export type Block =
  | { kind: "logo" }
  | { kind: "title"; text: string }
  | { kind: "heading"; text: string }
  /** `**bold**` and `~~smudged~~` spans are supported inside paragraph text. */
  | { kind: "para"; text: string; align?: "justify" | "left" | "center" }
  | { kind: "space"; pt: number }
  | { kind: "table"; columns: { label: string; width: number; align?: "left" | "right" | "center" }[]; rows: string[][] }
  | { kind: "signatures"; signers: { name: string; caption: string }[] }
  | { kind: "stamp"; title: string; body: string; angle: number };

export type ScannedDoc = { seed: string; header?: (page: number) => string; pages: Block[][] };

type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont };
type Rect = { x: number; y: number; w: number; h: number };

export async function scannedPdf(doc: ScannedDoc): Promise<Uint8Array> {
  const r = rng(doc.seed);
  const vector = await PDFDocument.create();
  const fonts: Fonts = {
    regular: await vector.embedFont(StandardFonts.TimesRoman),
    bold: await vector.embedFont(StandardFonts.TimesRomanBold),
    italic: await vector.embedFont(StandardFonts.TimesRomanItalic),
  };
  const smudges: Rect[][] = [];
  doc.pages.forEach((blocks, i) => {
    const page = vector.addPage([A4.w, A4.h]);
    smudges.push(layoutPage(page, fonts, blocks, i + 1, doc.pages.length, doc.header, r));
  });
  const rendered = mupdf.Document.openDocument(await vector.save(), "application/pdf");

  const out = await PDFDocument.create();
  stampMetadata(out);
  for (let i = 0; i < doc.pages.length; i++) {
    const jpg = await scanPage(rendered.loadPage(i), smudges[i] ?? [], r);
    const image = await out.embedJpg(jpg);
    out.addPage([A4.w, A4.h]).drawImage(image, { x: 0, y: 0, width: A4.w, height: A4.h });
  }
  return out.save();
}

function stampMetadata(pdf: PDFDocument) {
  pdf.setProducer("LASTRAL demo generator");
  pdf.setCreator("LASTRAL demo generator");
  pdf.setCreationDate(FIXED_DATE);
  pdf.setModificationDate(FIXED_DATE);
}

// ---------- layout ----------

/** pdf-lib's widthOfTextAtSize subtracts kerning that drawText never applies; sum glyphs instead. */
function measure(font: PDFFont, text: string, size: number): number {
  let w = 0;
  for (const ch of text) w += font.widthOfTextAtSize(ch, size);
  return w;
}

type Word = { text: string; bold: boolean; smudge: boolean };

function parseWords(text: string): Word[] {
  const words: Word[] = [];
  let bold = false;
  let smudge = false;
  // Punctuation right after a closing marker ("LTDA.**,") belongs to the previous word.
  let glue = false;
  for (const token of text.split(/(\*\*|~~|\s+)/)) {
    if (!token) continue;
    if (token === "**") bold = !bold;
    else if (token === "~~") smudge = !smudge;
    else if (/^\s+$/.test(token)) glue = false;
    else {
      const prev = words.at(-1);
      if (glue && prev) prev.text += token;
      else words.push({ text: token, bold, smudge });
      glue = true;
    }
  }
  return words;
}

function layoutPage(
  page: PDFPage,
  fonts: Fonts,
  blocks: Block[],
  n: number,
  total: number,
  header: ScannedDoc["header"],
  r: Rng,
): Rect[] {
  const smudges: Rect[] = [];
  const width = A4.w - 2 * MARGIN;
  let y = A4.h - MARGIN;

  if (header && n > 1) {
    const text = header(n);
    const w = measure(fonts.italic, text, 9.5);
    page.drawText(text, { x: A4.w - MARGIN - w, y: A4.h - 44, size: 9.5, font: fonts.italic });
  }
  const footW = measure(fonts.italic, FOOTER, 8.5);
  page.drawText(FOOTER, { x: (A4.w - footW) / 2, y: 34, size: 8.5, font: fonts.italic, color: grayscale(0.25) });
  const num = `Página ${n} de ${total}`;
  page.drawText(num, { x: A4.w - MARGIN - measure(fonts.regular, num, 9), y: 34, size: 9, font: fonts.regular });

  for (const block of blocks) {
    switch (block.kind) {
      case "logo":
        drawLogo(page, fonts, MARGIN, y - 42);
        y -= 70;
        break;
      case "title": {
        y -= 6;
        for (const line of wrap(block.text, fonts.bold, 15, width)) {
          const w = measure(fonts.bold, line, 15);
          page.drawText(line, { x: (A4.w - w) / 2, y: y - 15, size: 15, font: fonts.bold });
          y -= 21;
        }
        y -= 14;
        break;
      }
      case "heading":
        y -= 8;
        page.drawText(block.text, { x: MARGIN, y: y - 12.5, size: 12.5, font: fonts.bold });
        y -= 24;
        break;
      case "para":
        y = drawParagraph(page, fonts, block.text, block.align ?? "justify", y, width, smudges);
        break;
      case "space":
        y -= block.pt;
        break;
      case "table":
        y = drawTable(page, fonts, block, y);
        break;
      case "signatures":
        y = drawSignatures(page, fonts, block.signers, y, width, smudges, r);
        break;
      case "stamp":
        drawStamp(page, fonts, block, A4.w - MARGIN - 130, y - 70);
        y -= 150;
        break;
    }
  }
  return smudges;
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(font, next, size) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const BODY = 11.5;
const LEADING = 16;

function drawParagraph(
  page: PDFPage,
  fonts: Fonts,
  text: string,
  align: "justify" | "left" | "center",
  top: number,
  width: number,
  smudges: Rect[],
): number {
  const words = parseWords(text);
  const font = (w: Word) => (w.bold ? fonts.bold : fonts.regular);
  const space = measure(fonts.regular, " ", BODY);
  const lines: Word[][] = [];
  let line: Word[] = [];
  let lineW = 0;
  for (const word of words) {
    const w = measure(font(word), word.text, BODY);
    if (line.length && lineW + space + w > width) {
      lines.push(line);
      line = [];
      lineW = 0;
    }
    lineW += (line.length ? space : 0) + w;
    line.push(word);
  }
  if (line.length) lines.push(line);

  let y = top;
  lines.forEach((ws, li) => {
    const widths = ws.map((w) => measure(font(w), w.text, BODY));
    const natural = widths.reduce((a, b) => a + b, 0) + space * (ws.length - 1);
    const last = li === lines.length - 1;
    let gap = space;
    let x = MARGIN;
    if (align === "justify" && !last && ws.length > 1) gap = (width - natural + space * (ws.length - 1)) / (ws.length - 1);
    if (align === "center") x = MARGIN + (width - natural) / 2;
    const baseline = y - BODY;
    ws.forEach((w, i) => {
      page.drawText(w.text, { x, y: baseline, size: BODY, font: font(w) });
      if (w.smudge) smudges.push({ x: x - 1, y: baseline - 3, w: widths[i]! + 2, h: BODY + 4 });
      x += widths[i]! + gap;
    });
    y -= LEADING;
  });
  return y - 6;
}

function drawTable(page: PDFPage, fonts: Fonts, t: Extract<Block, { kind: "table" }>, top: number): number {
  const rowH = 22;
  const total = t.columns.reduce((a, c) => a + c.width, 0);
  const left = MARGIN + (A4.w - 2 * MARGIN - total) / 2;
  const rows = [t.columns.map((c) => c.label), ...t.rows];
  const bottom = top - rowH * rows.length;
  page.drawRectangle({ x: left, y: top - rowH, width: total, height: rowH, color: grayscale(0.88) });
  rows.forEach((cells, ri) => {
    let x = left;
    const font = ri === 0 ? fonts.bold : fonts.regular;
    cells.forEach((cell, ci) => {
      const col = t.columns[ci]!;
      const w = measure(font, cell, 11);
      const align = ri === 0 ? "center" : (col.align ?? "left");
      const cx = align === "left" ? x + 6 : align === "right" ? x + col.width - 6 - w : x + (col.width - w) / 2;
      page.drawText(cell, { x: cx, y: top - rowH * ri - 15, size: 11, font });
      x += col.width;
    });
  });
  const line = { thickness: 0.9, color: grayscale(0) };
  for (let i = 0; i <= rows.length; i++) page.drawLine({ start: { x: left, y: top - rowH * i }, end: { x: left + total, y: top - rowH * i }, ...line });
  let x = left;
  for (const col of [...t.columns, null]) {
    page.drawLine({ start: { x, y: top }, end: { x, y: bottom }, ...line });
    if (col) x += col.width;
  }
  return bottom - 14;
}

function drawLogo(page: PDFPage, fonts: Fonts, x: number, y: number) {
  const ink = rgb(0.1, 0.1, 0.1);
  // A stylized building: three rising bars under a roof line.
  [16, 26, 36].forEach((h, i) => page.drawRectangle({ x: x + i * 11, y, width: 8, height: h, color: ink }));
  page.drawSvgPath("M -5 -40 L 15 -53 L 35 -40", { x, y, borderColor: ink, borderWidth: 2.4 });
  page.drawText("Construtora Alfa", { x: x + 48, y: y + 14, size: 19, font: fonts.bold, color: ink });
  page.drawText("ENGENHARIA E OBRAS", { x: x + 49, y: y + 1, size: 7.5, font: fonts.regular, color: ink });
  page.drawLine({ start: { x, y: y - 10 }, end: { x: A4.w - MARGIN, y: y - 10 }, thickness: 0.6, color: grayscale(0.4) });
}

/**
 * A cursive-looking signature: two pen-down words of looped "letters" (small, tall or descending
 * loops, slanted), then an underline flourish.
 */
function signaturePath(r: Rng, width: number, height: number): string {
  const slant = between(r, 0.15, 0.45);
  const base = height * 0.7;
  const unit = height * 0.42;
  const strokes: [number, number][][] = [];
  let x = 0;
  for (const letters of [Math.floor(between(r, 2, 4)), Math.floor(between(r, 4, 7))]) {
    const pts: [number, number][] = [];
    for (let l = 0; l < letters; l++) {
      const kind = r();
      const h =
        l === 0 ? unit * between(r, 1.8, 2.3)
        : kind < 0.55 ? unit * between(r, 0.5, 0.8)
        : kind < 0.85 ? unit * between(r, 1.3, 1.7)
        : -unit * between(r, 1.0, 1.4);
      const w = (l === 0 ? 1.6 : 1) * between(r, 9, 15);
      const loop = between(r, 4, 7);
      for (let i = 0; i <= 24; i++) {
        const u = i / 24;
        const py = base - (h * (1 - Math.cos(2 * Math.PI * u))) / 2 + between(r, -0.3, 0.3);
        pts.push([x + w * u - loop * Math.sin(2 * Math.PI * u) + slant * (base - py), py]);
      }
      x += w;
    }
    strokes.push(pts);
    x += between(r, 8, 16);
  }
  const k = width / x;
  const f = (p: [number, number]) => `${(p[0] * k).toFixed(2)} ${p[1].toFixed(2)}`;
  const fy = height * between(r, 0.85, 1.0);
  const flourish = `M ${f([x * 0.05, fy])} Q ${f([x * 0.5, fy + between(r, 3, 9)])} ${f([x * between(r, 0.95, 1.1), fy - between(r, 4, 12)])}`;
  return [...strokes.map((pts) => pts.map((p, i) => `${i ? "L" : "M"} ${f(p)}`).join(" ")), flourish].join(" ");
}

function drawSignatures(
  page: PDFPage,
  fonts: Fonts,
  signers: { name: string; caption: string }[],
  top: number,
  width: number,
  smudges: Rect[],
  r: Rng,
): number {
  let y = top - 20;
  for (const s of signers) {
    const lineY = y - 52;
    const sigW = 150;
    // Seeded by name, so a person signs the same way in every document.
    page.drawSvgPath(signaturePath(rng(s.name), sigW, 40), {
      x: MARGIN + 60 + between(r, -10, 30),
      y: lineY + 46,
      borderColor: INK,
      borderWidth: 1.3,
    });
    page.drawLine({ start: { x: MARGIN + 40, y: lineY }, end: { x: MARGIN + 300, y: lineY }, thickness: 0.7 });
    drawParagraph(page, fonts, s.caption, "left", lineY - 4, width, smudges);
    y = lineY - 50;
  }
  return y;
}

function drawStamp(page: PDFPage, fonts: Fonts, s: Extract<Block, { kind: "stamp" }>, cx: number, cy: number) {
  const w = 230;
  const ink = rgb(0.25, 0.2, 0.55);
  const lines = wrap(s.body, fonts.regular, 8.5, w - 20);
  const h = 34 + lines.length * 11;
  const a = (s.angle * Math.PI) / 180;
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), cx, cy));
  const opts = { color: ink, opacity: 0.85 };
  page.drawRectangle({ x: -w / 2, y: -h / 2, width: w, height: h, borderColor: ink, borderWidth: 2, borderOpacity: 0.85 });
  page.drawRectangle({ x: -w / 2 + 3.5, y: -h / 2 + 3.5, width: w - 7, height: h - 7, borderColor: ink, borderWidth: 0.7, borderOpacity: 0.85 });
  const tw = measure(fonts.bold, s.title, 9.5);
  page.drawText(s.title, { x: -tw / 2, y: h / 2 - 19, size: 9.5, font: fonts.bold, ...opts });
  lines.forEach((line, i) => {
    const lw = measure(fonts.regular, line, 8.5);
    page.drawText(line, { x: -lw / 2, y: h / 2 - 33 - i * 11, size: 8.5, font: fonts.regular, ...opts });
  });
  page.pushOperators(popGraphicsState());
}

// ---------- scan ----------

async function scanPage(page: mupdf.Page, smudges: Rect[], r: Rng): Promise<Uint8Array> {
  const scale = DPI / 72;
  const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceGray, false);
  const width = pix.getWidth();
  const height = pix.getHeight();
  const stride = pix.getStride();
  const src = pix.getPixels();
  const px = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) px.set(src.subarray(y * stride, y * stride + width), y * width);

  for (const s of smudges) smudge(px, width, height, toPixels(s, scale), r);

  // Paper tone and toner: ink never reaches pure black, paper is off-white, plus grain and specks.
  const paper = between(r, 236, 244);
  for (let i = 0; i < px.length; i++) {
    const v = 28 + (px[i]! / 255) * (paper - 28) + (r() - 0.5) * 14;
    px[i] = Math.max(0, Math.min(255, v));
  }
  for (let k = 0; k < 60; k++) {
    const x = Math.floor(r() * width), y = Math.floor(r() * height);
    px[y * width + x] = 90;
  }

  const bg = { r: paper, g: paper, b: paper };
  const rotated = await sharp(px, { raw: { width, height, channels: 1 } })
    .rotate(between(r, -0.6, 0.6), { background: bg })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const left = Math.floor((rotated.info.width - width) / 2);
  const top = Math.floor((rotated.info.height - height) / 2);
  return sharp(rotated.data, { raw: { width: rotated.info.width, height: rotated.info.height, channels: rotated.info.channels } })
    .extract({ left, top, width, height })
    .blur(0.55)
    .toColourspace("b-w")
    .jpeg({ quality: 82 })
    .toBuffer();
}

function toPixels(s: Rect, scale: number): Rect {
  return { x: Math.round(s.x * scale), y: Math.round((A4.h - s.y - s.h) * scale), w: Math.round(s.w * scale), h: Math.round(s.h * scale) };
}

/** Fades and blurs a word and drops random pixels, so OCR reads it with low confidence. */
function smudge(px: Uint8Array, width: number, height: number, b: Rect, r: Rng) {
  const at = (x: number, y: number) => px[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))]!;
  const copy = new Uint8Array(b.w * b.h);
  const rad = 1;
  for (let y = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++) {
      let sum = 0;
      for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) sum += at(b.x + x + dx, b.y + y + dy + Math.round(dx / 2));
      copy[y * b.w + x] = sum / (2 * rad + 1) ** 2;
    }
  for (let y = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++) {
      const faded = 255 - (255 - copy[y * b.w + x]!) * 0.72;
      px[(b.y + y) * width + b.x + x] = r() < 0.1 ? 255 : faded;
    }
}
