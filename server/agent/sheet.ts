// The spreadsheet reader of the input engines (server/ingest/engines/sheet.ts), loaded when first
// used: until that engine is merged into this checkout, read("files/….xlsx") says it is missing.
export type SheetRows = { sheets: string[]; sheet: string; columns: string[]; rows: Record<string, unknown>[]; total: number };

type Reader = (bytes: Uint8Array, opts: { sheet?: string; limit?: number; offset?: number }) => SheetRows;

const engine = "../ingest/engines/sheet.ts";

export async function readSheetRows(bytes: Uint8Array, opts: { sheet?: string; limit?: number; offset?: number }): Promise<SheetRows> {
  const mod = (await import(engine).catch(() => null)) as { readSheetRows?: Reader } | null;
  if (!mod?.readSheetRows) throw new Error("Spreadsheets cannot be read as rows yet; read the document's sections instead.");
  return mod.readSheetRows(bytes, opts);
}
