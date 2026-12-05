// GET /api/evidence/:id: one evidence with what the viewer needs to show it. Evidence the person
// cannot read comes back with `readable: false` and nothing of its content, so the screen can say
// "Fonte fora do seu acesso" without leaking the quote.
import { Hono } from "hono";
import type { Evidence, View } from "../api-types.ts";
import type { AppEnv } from "../context.ts";
import type { Sql } from "../db.ts";
import { visibleNodes } from "../library/access.ts";
import { viewOf as libraryView } from "../library/routes.ts";
import { get, keys } from "../s3.ts";

type Row = { id: number; doc: number; path: string; titlePath: string[]; quote: string; pages: number[]; boxes: Evidence["boxes"]; exact: boolean; hash: string; ext: string | null; mime: string | null; pageImages: string[] | null };

export async function evidenceOf(db: Sql, org: string, person: number, ids: number[], opts: { view?: boolean } = {}): Promise<Evidence[]> {
  if (!ids.length) return [];
  const [rows, nodes] = await Promise.all([
    db<Row[]>`
    select e.id, e.doc, n.path, e.title_path as "titlePath", e.quote, e.pages, e.boxes, e.exact, e.hash,
      v.ext, v.mime, t.page_images as "pageImages"
    from evidence e join node n on n.id = e.doc
    left join lateral (select ext, mime from doc_version where node = e.doc and hash = e.hash order by n desc limit 1) v on true
    left join transcription t on t.hash = e.hash
    where e.id = any(${ids}) order by e.id`,
    visibleNodes(db, person),
  ]);
  const visible = new Set(nodes.map((n) => n.id));
  const out: Evidence[] = [];
  for (const r of rows) {
    const id = `E${r.id}`;
    if (!visible.has(r.doc)) {
      out.push({ id, doc: r.doc, path: "", quote: "", pages: [], boxes: [], exact: false, readable: false, view: null });
      continue;
    }
    out.push({
      id,
      doc: r.doc,
      path: ["library", r.path, ...r.titlePath].join("/"),
      quote: r.quote,
      pages: r.pages,
      boxes: r.boxes,
      exact: r.exact,
      readable: true,
      view: opts.view ? await viewOf(db, org, r) : null,
    });
  }
  return out;
}

/**
 * What the viewer draws for the cited original: the version cited (by its hash) for pages, DOCX
 * and notes; the library's view of the document for sheets and emails.
 */
async function viewOf(db: Sql, org: string, r: Row): Promise<View | null> {
  if (!r.ext) return null;
  const file = `files/${r.hash}.${r.ext}`;
  if (r.pageImages?.length) {
    return { kind: "pages", file, pages: r.pageImages.map((image, i) => ({ n: i + 1, image: image.startsWith("files/") ? image : `files/${image}` })) };
  }
  if (r.ext === "docx") return { kind: "docx", file };
  if (r.ext === "md" || r.ext === "txt") {
    const text = new TextDecoder().decode(await get(keys.file(org, `${r.hash}.${r.ext}`)));
    return { kind: "markdown", file, text };
  }
  return await libraryView(db, org, r.doc).catch(() => null);
}

export const evidence = new Hono<AppEnv>().get("/:id", async (c) => {
  const id = Number(c.req.param("id").replace(/^E/, ""));
  if (!Number.isInteger(id)) return c.json({ error: "Evidência não encontrada." }, 404);
  const [e] = await evidenceOf(c.get("db"), c.get("org"), c.get("person").id, [id], { view: true });
  if (!e) return c.json({ error: "Evidência não encontrada." }, 404);
  return c.json(e);
});
