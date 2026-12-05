// read("files/<hash12>.<ext>"): an original or a part extracted from it (a page, a crop), readable
// only when it belongs to a document the person can read. Images and PDFs go to the model as what
// they are; a spreadsheet comes back as typed rows.
import sharp from "sharp";
import { get, keys } from "../../s3.ts";
import { addressOf } from "../library.ts";
import { readSheetRows } from "../sheet.ts";
import { recordSources, ToolError, type ToolContext } from "./context.ts";

const images: Record<string, "image/png" | "image/jpeg" | "image/gif" | "image/webp"> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const maxImageBytes = 4_000_000;

/** The readable documents a file belongs to (empty: the person cannot read it). */
export async function ownersOf(c: ToolContext, name: string): Promise<number[]> {
  const lib = await c.library();
  const visible = lib.nodes.filter((n) => n.kind === "document").map((n) => n.id);
  if (!visible.length) return [];
  const hash = name.split(".")[0]!;
  const forms = [name, `files/${name}`];
  const rows = await c.db<{ node: number }[]>`
    select v.node from doc_version v where v.hash = ${hash} and v.node = any(${visible})
    union
    select v.node from transcription t join doc_version v on v.hash = t.hash
    where v.node = any(${visible}) and (t.parts && ${forms}::text[] or t.page_images && ${forms}::text[])`;
  return rows.map((r) => r.node);
}

export async function readFile(c: ToolContext, target: string, opts: { sheet?: string; limit?: number; offset?: number }): Promise<unknown> {
  const name = target.slice("files/".length);
  if (!/^[0-9a-f]{12}\.[a-z0-9]+$/.test(name)) throw new ToolError(`${target}: files are named files/<hash12>.<ext>.`);
  const owners = await ownersOf(c, name);
  if (!owners.length) throw new ToolError(`${target}: not found.`);
  const lib = await c.library();
  for (const id of owners) c.scopes.add(addressOf(lib.byId.get(id)!));
  await recordSources(c, owners);
  const ext = name.split(".")[1]!;
  const bytes = await get(keys.file(c.org, name));
  if (images[ext]) {
    let data = Buffer.from(bytes);
    let media = images[ext]!;
    if (data.length > maxImageBytes) {
      data = await sharp(data).resize({ width: 2000, height: 2000, fit: "inside" }).jpeg({ quality: 85 }).toBuffer();
      media = "image/jpeg";
    }
    c.pictures.push({ type: "text", text: `${target}:` }, { type: "image", source: { type: "base64", media_type: media, data: data.toString("base64") } });
    return `${target}: the image is shown after this output.`;
  }
  if (ext === "pdf") {
    c.pictures.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(bytes).toString("base64") }, title: target });
    return `${target}: the PDF is shown after this output.`;
  }
  if (ext === "xlsx" || ext === "xls" || ext === "csv") {
    return await readSheetRows(bytes, { sheet: opts.sheet, limit: opts.limit ?? 200, offset: opts.offset ?? 0 });
  }
  throw new ToolError(`${target}: a .${ext} file is read through its document's sections (read its library/… address).`);
}
