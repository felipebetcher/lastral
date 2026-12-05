// The library API: folders, documents, versions, notes, grants and the viewer's data.
import { Hono } from "hono";
import type { Grant, IngestStatus, Level, LibraryNode, Person, View } from "../api-types.ts";
import type { AppEnv } from "../context.ts";
import type { Sql } from "../db.ts";
import { emailView } from "../ingest/engines/eml.ts";
import { sheetView } from "../ingest/engines/sheet.ts";
import { get, keys } from "../s3.ts";
import { atLeast, levelOn, visibleNodes, type Visible } from "./access.ts";
import { addDocument, archiveNode, createFolder, LibraryError, moveNode } from "./ops.ts";

type VersionRow = {
  node: number;
  id: number;
  n: number;
  hash: string;
  ext: string;
  mime: string;
  size: number;
  createdAt: Date;
  createdBy: string | null;
};
type JobRow = { version: number; state: IngestStatus["state"]; step: string; detail: string | null; error: string | null };

/** The library nodes as the API returns them, for nodes the person can read. */
async function describe(db: Sql, nodes: Visible[]): Promise<LibraryNode[]> {
  const ids = nodes.filter((n) => n.kind === "document").map((n) => n.id);
  const versions = ids.length
    ? await db<VersionRow[]>`
        select v.node, v.id, v.n, v.hash, v.ext, v.mime, v.size, v.created_at as "createdAt", p.name as "createdBy"
        from node n join doc_version v on v.id = n.current_version left join person p on p.id = v.created_by
        where n.id in ${db(ids)}`
    : [];
  const jobs = versions.length
    ? await db<JobRow[]>`
        select distinct on (version) version, state, step, detail, error from ingest_job
        where version in ${db(versions.map((v) => v.id))} order by version, id desc`
    : [];
  const versionOf = new Map(versions.map((v) => [v.node, v]));
  const jobOf = new Map(jobs.map((j) => [j.version, j]));
  const created = new Map(
    (
      await db<{ id: number; createdAt: Date }[]>`select id, created_at as "createdAt" from node where id in ${db(nodes.map((n) => n.id).concat(0))}`
    ).map((r) => [r.id, r.createdAt]),
  );
  return nodes.map((n) => {
    const v = versionOf.get(n.id);
    const job = v && jobOf.get(v.id);
    return {
      id: n.id,
      parent: n.parent,
      name: n.name,
      kind: n.kind,
      path: n.path,
      level: n.level,
      version: v
        ? { n: v.n, hash: v.hash, ext: v.ext, mime: v.mime, size: v.size, createdAt: v.createdAt.toISOString(), createdBy: v.createdBy }
        : null,
      ingest: job ? { state: job.state, step: job.step, detail: job.detail, error: job.error } : null,
      createdAt: (created.get(n.id) ?? new Date()).toISOString(),
    };
  });
}

async function nodeFor(db: Sql, person: number, id: number): Promise<LibraryNode> {
  const all = await visibleNodes(db, person);
  const found = all.find((n) => n.id === id);
  if (!found) throw new LibraryError(404, "Item não encontrado.");
  return (await describe(db, [found]))[0]!;
}

async function need(db: Sql, person: number, node: number | null, level: Level) {
  if (node === null) return; // anyone may create at the root, and then manages what they created
  const has = await levelOn(db, person, node);
  if (!has) throw new LibraryError(404, "Item não encontrado.");
  if (!atLeast(has, level)) throw new LibraryError(403, level === "manage" ? "Você não gerencia este item." : "Você não pode alterar este item.");
}

function parentOf(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n)) throw new LibraryError(400, "Pasta inválida.");
  return n;
}

async function grantsOn(db: Sql, id: number): Promise<Grant[]> {
  const rows = await db<{ person: number; level: Level; node: number; nodePath: string; grantedBy: string | null; grantedAt: Date }[]>`
    with recursive up as (
      select id, parent from node where id = ${id}
      union all
      select n.id, n.parent from node n join up on n.id = up.parent
    )
    select a.person, a.level, a.node, n.path as "nodePath", g.name as "grantedBy", a.granted_at as "grantedAt"
    from up join access a on a.node = up.id join node n on n.id = a.node left join person g on g.id = a.granted_by
    order by char_length(n.path), a.person`;
  return rows.map((r) => ({ ...r, inherited: r.node !== id, grantedAt: r.grantedAt.toISOString() }));
}

export const library = new Hono<AppEnv>()
  .onError((err, c) => {
    if (err instanceof LibraryError) return c.json({ error: err.message }, err.status);
    throw err;
  })
  .get("/", async (c) => {
    const db = c.get("db");
    return c.json({ nodes: await describe(db, await visibleNodes(db, c.get("person").id)) });
  })
  .post("/folders", async (c) => {
    const db = c.get("db");
    const person = c.get("person").id;
    const body = await c.req.json<{ parent?: number | null; name: string }>();
    const parent = parentOf(body.parent);
    await need(db, person, parent, "edit");
    return c.json(await nodeFor(db, person, await createFolder(db, person, parent, body.name)));
  })
  .post("/upload", async (c) => {
    const db = c.get("db");
    const person = c.get("person").id;
    const form = await c.req.formData();
    const parent = parentOf(form.get("parent"));
    await need(db, person, parent, "edit");
    const ids: number[] = [];
    for (const file of form.getAll("file")) {
      if (typeof file === "string") continue;
      ids.push(await addDocument(db, c.get("org"), person, parent, file.name, new Uint8Array(await file.arrayBuffer()), file.type));
    }
    const all = await visibleNodes(db, person);
    return c.json({ nodes: await describe(db, all.filter((n) => ids.includes(n.id))) });
  })
  .post("/notes", async (c) => {
    const db = c.get("db");
    const person = c.get("person").id;
    const body = await c.req.json<{ parent?: number | null; name: string; content: string }>();
    const parent = parentOf(body.parent);
    await need(db, person, parent, "edit");
    const name = body.name.trim().toLowerCase().endsWith(".md") ? body.name : `${body.name.trim()}.md`;
    const id = await addDocument(db, c.get("org"), person, parent, name, new TextEncoder().encode(body.content), "text/markdown");
    return c.json(await nodeFor(db, person, id));
  })
  .put("/notes/:id", async (c) => {
    const db = c.get("db");
    const person = c.get("person").id;
    const id = Number(c.req.param("id"));
    await need(db, person, id, "edit");
    const { content } = await c.req.json<{ content: string }>();
    const [node] = await db<{ parent: number | null; name: string }[]>`select parent, name from node where id = ${id}`;
    await addDocument(db, c.get("org"), person, node!.parent, node!.name, new TextEncoder().encode(content), "text/markdown");
    return c.json(await nodeFor(db, person, id));
  })
  .post("/nodes/:id/version", async (c) => {
    const db = c.get("db");
    const person = c.get("person").id;
    const id = Number(c.req.param("id"));
    await need(db, person, id, "edit");
    const file = (await c.req.formData()).get("file");
    if (!file || typeof file === "string") throw new LibraryError(400, "Envie um arquivo.");
    const [node] = await db<{ parent: number | null; name: string; kind: string }[]>`select parent, name, kind from node where id = ${id}`;
    if (node!.kind !== "document") throw new LibraryError(400, "Só documentos têm versões.");
    await addDocument(db, c.get("org"), person, node!.parent, node!.name, new Uint8Array(await file.arrayBuffer()), file.type);
    return c.json(await nodeFor(db, person, id));
  })
  .patch("/nodes/:id", async (c) => {
    const db = c.get("db");
    const person = c.get("person").id;
    const id = Number(c.req.param("id"));
    const body = await c.req.json<{ name?: string; parent?: number | null }>();
    await need(db, person, id, "edit");
    const parent = body.parent === undefined ? undefined : parentOf(body.parent);
    if (parent !== undefined) await need(db, person, parent, "edit");
    await moveNode(db, person, id, { name: body.name, parent });
    return c.json(await nodeFor(db, person, id));
  })
  .post("/nodes/:id/archive", async (c) => {
    const db = c.get("db");
    const person = c.get("person").id;
    const id = Number(c.req.param("id"));
    await need(db, person, id, "edit");
    await archiveNode(db, person, id);
    return c.json({ ok: true });
  })
  .post("/nodes/:id/retry", async (c) => {
    const db = c.get("db");
    const person = c.get("person").id;
    const id = Number(c.req.param("id"));
    await need(db, person, id, "edit");
    await db`update ingest_job set state = 'queued', error = null, step = 'received', detail = null, locked_at = null, updated_at = now()
      where id = (select j.id from ingest_job j join node n on n.current_version = j.version where n.id = ${id} order by j.id desc limit 1)
        and state = 'failed'`;
    return c.json(await nodeFor(db, person, id));
  })
  .get("/nodes/:id/access", async (c) => {
    const db = c.get("db");
    const id = Number(c.req.param("id"));
    await need(db, c.get("person").id, id, "manage");
    const people = await db<Person[]>`select id, name, email, is_admin as "isAdmin" from person order by name`;
    return c.json({ grants: await grantsOn(db, id), people });
  })
  .put("/nodes/:id/access", async (c) => {
    const db = c.get("db");
    const me = c.get("person").id;
    const id = Number(c.req.param("id"));
    await need(db, me, id, "manage");
    const { person, level } = await c.req.json<{ person: number; level: Level | null }>();
    if (level === null) await db`delete from access where node = ${id} and person = ${person}`;
    else if (!["read", "edit", "manage"].includes(level)) throw new LibraryError(400, "Nível inválido.");
    else
      await db`insert into access (node, person, level, granted_by) values (${id}, ${person}, ${level}, ${me})
        on conflict (node, person) do update set level = excluded.level, granted_by = excluded.granted_by, granted_at = now()`;
    return c.json({ grants: await grantsOn(db, id) });
  })
  .get("/nodes/:id/view", async (c) => {
    const db = c.get("db");
    const id = Number(c.req.param("id"));
    await need(db, c.get("person").id, id, "read");
    return c.json(await viewOf(db, c.get("org"), id));
  });

/** What the viewer needs to show a document's original. */
export async function viewOf(db: Sql, org: string, id: number): Promise<View> {
  const [doc] = await db<{ hash: string; ext: string; mime: string; pageImages: string[] | null }[]>`
    select v.hash, v.ext, v.mime, t.page_images as "pageImages"
    from node n join doc_version v on v.id = n.current_version left join transcription t on t.hash = v.hash
    where n.id = ${id}`;
  if (!doc) throw new LibraryError(404, "Documento não encontrado.");
  const file = `${doc.hash}.${doc.ext}`;
  switch (doc.ext) {
    case "pdf":
    case "png":
    case "jpg":
    case "jpeg":
    case "tif":
    case "tiff":
      return { kind: "pages", file, pages: (doc.pageImages ?? []).map((image, i) => ({ n: i + 1, image })) };
    case "docx":
      return { kind: "docx", file };
    case "xlsx":
    case "xls":
    case "csv":
      return { kind: "sheet", file, sheets: sheetView(await get(keys.file(org, file))) };
    case "eml": {
      const view = await emailView(await get(keys.file(org, file)));
      const children = await db<{ id: number; name: string }[]>`select id, name from node where parent = ${id} and archived_at is null order by name`;
      return { kind: "email", file, headers: view.headers, body: view.body, attachments: children };
    }
    default:
      return { kind: "markdown", file, text: new TextDecoder().decode(await get(keys.file(org, file))) };
  }
}
