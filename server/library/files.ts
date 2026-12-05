// GET /api/files/:name: the bytes of files/<name> (an original or a part extracted from one), when
// it belongs to a document the person reads. Names are content hashes, so responses never change.
import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { extOf, mimeOf } from "../ingest/engine.ts";
import { get, keys } from "../s3.ts";
import { visibleNodes } from "./access.ts";

export const files = new Hono<AppEnv>().get("/:name", async (c) => {
  const db = c.get("db");
  const name = c.req.param("name");
  if (!/^[0-9a-f]{12}\.[a-z0-9]+$/.test(name)) return c.json({ error: "Arquivo não encontrado." }, 404);
  // The documents the name belongs to and what the person reads, asked together.
  const [owners, visible] = await Promise.all([
    db<{ node: number }[]>`
      select v.node from doc_version v left join transcription t on t.hash = v.hash
      where v.hash || '.' || v.ext = ${name} or ${name} = any(t.parts) or ${name} = any(t.page_images)`,
    visibleNodes(db, c.get("person").id),
  ]);
  const readable = new Set(visible.map((n) => n.id));
  const allowed = owners.some((o) => readable.has(o.node));
  if (!allowed) return c.json({ error: "Arquivo não encontrado." }, 404);
  const bytes = await get(keys.file(c.get("org"), name));
  return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
    "content-type": mimeOf(extOf(name)),
    "cache-control": "private, max-age=31536000, immutable",
  });
});
