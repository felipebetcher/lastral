// Page renders, single-page facsimiles and crops for paged originals (PDF and scanned images).
import * as mupdf from "mupdf";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";

/** left, top, width, height, normalized 0..1 to the page (Textract's BoundingBox). */
export type Box = [number, number, number, number];

export type Page = {
  /** The page alone: a one-page PDF, or for an image the original itself. */
  facs: { bytes: Uint8Array; ext: string; mime: string };
  /** The page rendered to PNG. */
  png: Uint8Array;
};

const DPI = 150;

export async function renderPages(bytes: Uint8Array, ext: string, mime: string): Promise<Page[]> {
  return ext === "pdf" ? renderPdf(bytes) : renderImage(bytes, ext, mime);
}

async function renderPdf(bytes: Uint8Array): Promise<Page[]> {
  const source = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const doc = mupdf.Document.openDocument(bytes, "application/pdf");
  try {
    const pages: Page[] = [];
    const scale = mupdf.Matrix.scale(DPI / 72, DPI / 72);
    for (let i = 0; i < doc.countPages(); i++) {
      // No metadata: the same page always gives the same bytes, so the same files/<hash12>.pdf name.
      const single = await PDFDocument.create({ updateMetadata: false });
      const [copied] = await single.copyPages(source, [i]);
      single.addPage(copied!);
      const page = doc.loadPage(i);
      const pixmap = page.toPixmap(scale, mupdf.ColorSpace.DeviceRGB, false, true);
      pages.push({
        facs: { bytes: await single.save(), ext: "pdf", mime: "application/pdf" },
        png: pixmap.asPNG(),
      });
      pixmap.destroy();
      page.destroy();
    }
    return pages;
  } finally {
    doc.destroy();
  }
}

async function renderImage(bytes: Uint8Array, ext: string, mime: string): Promise<Page[]> {
  // A multi-page TIFF is one original for every page; Textract reads its pages in the same order.
  const { pages = 1 } = await sharp(bytes).metadata();
  const out: Page[] = [];
  for (let page = 0; page < pages; page++) {
    const png = await sharp(bytes, { page }).png().toBuffer();
    out.push({ facs: { bytes, ext, mime }, png: new Uint8Array(png) });
  }
  return out;
}

/** Crops a normalized box out of a page render, with a margin (normalized) around it. */
export async function crop(png: Uint8Array, box: Box, margin = 0.01): Promise<Uint8Array> {
  const image = sharp(png);
  const { width = 0, height = 0 } = await image.metadata();
  const [l, t, w, h] = box;
  const left = Math.max(0, Math.floor((l - margin) * width));
  const top = Math.max(0, Math.floor((t - margin) * height));
  const right = Math.min(width, Math.ceil((l + w + margin) * width));
  const bottom = Math.min(height, Math.ceil((t + h + margin) * height));
  const out = await image
    .extract({ left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) })
    .png()
    .toBuffer();
  return new Uint8Array(out);
}

/**
 * Whether the ink inside a box is colored (stamp ink, a blue pen) rather than black or gray:
 * the mean saturation of the darker pixels.
 */
export async function coloredInk(png: Uint8Array, box: Box): Promise<boolean> {
  const { data, info } = await sharp(await crop(png, box, 0)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let ink = 0;
  let saturation = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (min > 170) continue; // paper
    ink++;
    saturation += max === 0 ? 0 : (max - min) / max;
  }
  return ink > 30 && saturation / ink > 0.3;
}
