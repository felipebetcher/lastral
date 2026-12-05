// Every format the library reads, tried in order.
import type { Engine } from "../engine.ts";
import { docxEngine } from "./docx.ts";
import { emlEngine } from "./eml.ts";
import { markdownEngine } from "./markdown.ts";
import { pdfEngine } from "./pdf.ts";
import { sheetEngine } from "./sheet.ts";

export const engines: Engine[] = [pdfEngine, docxEngine, sheetEngine, emlEngine, markdownEngine];

export function engineFor(ext: string, mime: string): Engine | undefined {
  return engines.find((e) => e.accepts(ext, mime));
}
