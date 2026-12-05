// XLSX, XLS and CSV: `# <sheet name>` then a GFM table of the displayed values (docs/design.md, section 4).
import * as XLSX from "xlsx";
import type { Engine } from "../engine.ts";

export type SheetValue = string | number | boolean | Date | null;

export const sheetEngine: Engine = {
  name: "sheet",
  accepts: (ext) => ext === "xlsx" || ext === "xls" || ext === "csv",
  async translate({ bytes }) {
    const blocks = sheetView(bytes).map(({ name, rows }) => {
      const table = gfmTable(rows);
      return table ? `# ${name}\n\n${table}` : `# ${name}`;
    });
    return { markdown: blocks.join("\n\n"), parts: [], words: [], pageImages: [], pages: null, children: [] };
  },
};

/** Every sheet's displayed (formatted) cell text, without empty leading and trailing rows or trailing columns. */
export function sheetView(bytes: Uint8Array): { name: string; rows: string[][] }[] {
  const book = load(bytes);
  return book.SheetNames.map((name) => ({ name, rows: displayed(book.Sheets[name]!) }));
}

/** Typed rows of one sheet (the first by default), keyed by the header row's text. */
export function readSheetRows(
  bytes: Uint8Array,
  opts: { sheet?: string; limit?: number; offset?: number } = {},
): { sheets: string[]; sheet: string; columns: string[]; rows: Record<string, SheetValue>[]; total: number } {
  const book = load(bytes);
  const sheet = opts.sheet ?? book.SheetNames[0];
  if (sheet === undefined || !book.Sheets[sheet]) throw new Error(`sheet "${opts.sheet}" not found; sheets: ${book.SheetNames.join(", ")}`);
  const ws = book.Sheets[sheet]!;
  const shown = displayed(ws);
  const typed = (XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true }) as SheetValue[][]).map(
    (row) => row.map((v) => (v === "" ? null : v)),
  );
  // Align the typed rows with the displayed ones, which dropped the empty leading rows.
  const first = typed.findIndex((row) => row.some((v) => v !== null));
  const columns = uniqueNames((shown[0] ?? []).map((h, i) => h.trim() || XLSX.utils.encode_col(i)));
  const body = shown.length ? typed.slice(first + 1, first + shown.length) : [];
  const offset = opts.offset ?? 0;
  const page = body.slice(offset, opts.limit === undefined ? undefined : offset + opts.limit);
  const rows = page.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i] ?? null])));
  return { sheets: book.SheetNames, sheet, columns, rows, total: body.length };
}

function load(bytes: Uint8Array): XLSX.WorkBook {
  // ZIP (xlsx) or OLE (xls) by their magic bytes; anything else is CSV text, read as UTF-8 and
  // kept as written (no number or date guessing).
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const ole = bytes[0] === 0xd0 && bytes[1] === 0xcf;
  if (zip || ole) return XLSX.read(bytes, { type: "array", cellDates: true });
  return XLSX.read(new TextDecoder().decode(bytes).replace(/^﻿/, ""), { type: "string", raw: true });
}

function displayed(ws: XLSX.WorkSheet): string[][] {
  const rows = (XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "", blankrows: true }) as unknown[][]).map((row) =>
    row.map((v) => String(v ?? "")),
  );
  const empty = (row: string[]) => row.every((v) => v.trim() === "");
  while (rows.length && empty(rows.at(-1)!)) rows.pop();
  while (rows.length && empty(rows[0]!)) rows.shift();
  const width = Math.max(0, ...rows.map((row) => row.findLastIndex((v) => v.trim() !== "") + 1));
  return rows.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ""));
}

function gfmTable(rows: string[][]): string {
  if (!rows.length || !rows[0]!.length) return "";
  const line = (row: string[]) => `| ${row.map(cell).join(" | ")} |`;
  return [line(rows[0]!), line(rows[0]!.map(() => "---")), ...rows.slice(1).map(line)].join("\n");
}

function cell(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>").trim();
}

function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n > 1 ? `${name} (${n})` : name;
  });
}
