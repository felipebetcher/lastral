// The contract between the input pipeline and the engines, one engine per file format. An engine
// is a pure translation of an original into its transcription body (docs/design.md, sections 4
// and 6); the pipeline stores what it returns, adds the facsimile line and builds the index.

export type FigureType = "signature" | "initials" | "seal" | "logo" | "chart" | "photo" | "other";

/** A file extracted from the original, stored as files/<name>. */
export type Part = {
  /** "<hash12>.<ext>": use `partName`. */
  name: string;
  bytes: Uint8Array;
  mime: string;
};

/** A word read on a page, with its box normalized 0..1 to the page: left, top, width, height. */
export type Word = { page: number; seq: number; text: string; box: [number, number, number, number] };

/** A document inside the original (an email's attachment), ingested on its own as a child node. */
export type Child = { name: string; bytes: Uint8Array; mime: string };

export type Translation = {
  /** The transcription without its first line (the pipeline adds the facsimile line). */
  markdown: string;
  parts: Part[];
  words: Word[];
  /** For paged formats, the name of the WebP render of each page, in order ("<hash12>.webp"). */
  pageImages: string[];
  pages: number | null;
  children: Child[];
};

export type EngineInput = {
  org: string;
  bytes: Uint8Array;
  /** The document's file name, e.g. "Contrato 014-2024 Fornecedor B.pdf". */
  name: string;
  ext: string;
  mime: string;
  /** hash12 of the original. */
  hash: string;
  /** The original's S3 key (Textract reads it from there). */
  key: string;
  /** Reports progress to the library screen: a step id and a short pt-BR detail. */
  progress(step: string, detail?: string): Promise<void>;
};

export type Engine = {
  name: string;
  accepts(ext: string, mime: string): boolean;
  translate(input: EngineInput): Promise<Translation>;
};

export function partName(bytes: Uint8Array, ext: string): string {
  return `${new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 12)}.${ext}`;
}

const mimes: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  tif: "image/tiff",
  tiff: "image/tiff",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  eml: "message/rfc822",
  md: "text/markdown",
  txt: "text/plain",
};

export function mimeOf(ext: string): string {
  return mimes[ext.toLowerCase()] ?? "application/octet-stream";
}

export function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}
