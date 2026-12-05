// Changes to the library (layer 1), shared by the API and the seed. Every change appends to
// library_change, which is what makes results that consulted the changed place stale.
import type { Sql } from "../db.ts";
import { extOf, mimeOf } from "../ingest/engine.ts";
import { putFile } from "../s3.ts";

export class LibraryError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

export function cleanName(name: string): string {
  const clean = name.trim().normalize("NFC");
  if (!clean || clean.includes("/") || clean === "." || clean === "..") throw new LibraryError(400, "Nome inválido.");
  return clean;
}

async function pathUnder(db: Sql, parent: number | null, name: string): Promise<string> {
  if (parent === null) return name;
  const [p] = await db<{ path: string }[]>`select path from node where id = ${parent} and archived_at is null`;
  if (!p) throw new LibraryError(404, "Pasta não encontrada.");
  return `${p.path}/${name}`;
}

async function assertFree(db: Sql, path: string, except?: number) {
  const [dup] = await db<{ id: number }[]>`select id from node where path = ${path} and archived_at is null`;
  if (dup && dup.id !== except) throw new LibraryError(409, "Já existe um item com esse nome aqui.");
}

/** Whoever creates something at the root manages it: otherwise nobody could. */
async function grantCreator(db: Sql, node: number, person: number) {
  await db`insert into access (node, person, level, granted_by) values (${node}, ${person}, 'manage', ${person})
    on conflict (node, person) do update set level = 'manage'`;
}

export async function createFolder(db: Sql, person: number, parent: number | null, rawName: string): Promise<number> {
  const name = cleanName(rawName);
  const path = await pathUnder(db, parent, name);
  await assertFree(db, path);
  const [node] = await db<{ id: number }[]>`
    insert into node (parent, name, kind, path, created_by) values (${parent}, ${name}, 'folder', ${path}, ${person}) returning id`;
  await db`insert into library_change (node, kind, path, by_person) values (${node!.id}, 'added', ${path}, ${person})`;
  if (parent === null) await grantCreator(db, node!.id, person);
  return node!.id;
}

/**
 * Stores a file in the library: a new document, or a new version when a document already lives at
 * that path (the same bytes again change nothing). Queues its input job.
 */
export async function addDocument(
  db: Sql,
  org: string,
  person: number | null,
  parent: number | null,
  rawName: string,
  bytes: Uint8Array,
  givenMime?: string,
): Promise<number> {
  const name = cleanName(rawName);
  const ext = extOf(name) || "bin";
  const mime = givenMime && givenMime !== "application/octet-stream" ? givenMime : mimeOf(ext);
  const file = await putFile(org, bytes, ext, mime);
  const hash = file.slice(0, 12);
  const path = await pathUnder(db, parent, name);

  return await db.begin(async (tx) => {
    const [existing] = await tx<{ id: number; kind: string; hash: string | null }[]>`
      select n.id, n.kind, v.hash from node n left join doc_version v on v.id = n.current_version
      where n.path = ${path} and n.archived_at is null for update of n`;
    if (existing && existing.kind !== "document") throw new LibraryError(409, "Já existe uma pasta com esse nome aqui.");
    if (existing && existing.hash === hash) return existing.id;

    let id: number;
    let n = 1;
    if (existing) {
      id = existing.id;
      const [next] = await tx<{ n: number }[]>`select coalesce(max(n), 0) + 1 as n from doc_version where node = ${id}`;
      n = next!.n;
    } else {
      const [node] = await tx<{ id: number }[]>`
        insert into node (parent, name, kind, path, created_by) values (${parent}, ${name}, 'document', ${path}, ${person}) returning id`;
      id = node!.id;
      if (parent === null && person !== null) await grantCreator(tx as unknown as Sql, id, person);
    }
    const [version] = await tx<{ id: number }[]>`
      insert into doc_version (node, n, hash, ext, mime, size, created_by)
      values (${id}, ${n}, ${hash}, ${ext}, ${mime}, ${bytes.byteLength}, ${person}) returning id`;
    await tx`update node set current_version = ${version!.id} where id = ${id}`;
    await tx`insert into library_change (node, kind, path, by_person) values (${id}, ${existing ? "version" : "added"}, ${path}, ${person})`;
    await tx`insert into ingest_job (version) values (${version!.id})`;
    return id;
  });
}

/** Renames and/or moves a node, carrying the paths of everything below it. */
export async function moveNode(db: Sql, person: number, id: number, change: { name?: string; parent?: number | null }) {
  const [node] = await db<{ id: number; parent: number | null; name: string; path: string }[]>`
    select id, parent, name, path from node where id = ${id} and archived_at is null`;
  if (!node) throw new LibraryError(404, "Item não encontrado.");
  const name = change.name !== undefined ? cleanName(change.name) : node.name;
  const parent = change.parent !== undefined ? change.parent : node.parent;
  if (parent !== null) {
    const [target] = await db<{ path: string }[]>`select path from node where id = ${parent} and kind = 'folder' and archived_at is null`;
    if (!target) throw new LibraryError(404, "Pasta de destino não encontrada.");
    if (target.path === node.path || target.path.startsWith(node.path + "/")) throw new LibraryError(400, "Não dá para mover uma pasta para dentro dela mesma.");
  }
  const path = await pathUnder(db, parent, name);
  if (path === node.path) return;
  await assertFree(db, path, id);
  await db.begin(async (tx) => {
    await tx`update node set name = ${name}, parent = ${parent} where id = ${id}`;
    await tx`update node set path = ${path} || substr(path, char_length(${node.path}) + 1)
      where archived_at is null and (id = ${id} or left(path, char_length(${node.path}) + 1) = ${node.path + "/"})`;
    await tx`insert into library_change (node, kind, path, old_path, by_person)
      values (${id}, ${parent !== node.parent ? "moved" : "renamed"}, ${path}, ${node.path}, ${person})`;
  });
}

export async function archiveNode(db: Sql, person: number, id: number) {
  const [node] = await db<{ path: string }[]>`select path from node where id = ${id} and archived_at is null`;
  if (!node) throw new LibraryError(404, "Item não encontrado.");
  await db.begin(async (tx) => {
    await tx`update node set archived_at = now()
      where archived_at is null and (id = ${id} or left(path, char_length(${node.path}) + 1) = ${node.path + "/"})`;
    await tx`insert into library_change (node, kind, path, by_person) values (${id}, 'archived', ${node.path}, ${person})`;
  });
}
