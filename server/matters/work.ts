// Work files: Markdown under a matter's work/, each write a new version. A version keeps the
// library scopes its turn consulted and the last library change it saw, so a later change under
// one of those scopes marks the file stale (docs/design.md, section 7).
import type { WorkFile, WorkVersion } from "../api-types.ts";
import type { Sql } from "../db.ts";
import { visibleNodes } from "../library/access.ts";

export type Author = { kind: "person"; person: number } | { kind: "agent" } | { kind: "task"; task: number };

export class WorkError extends Error {}

/** A path relative to work/, checked: Markdown, no empty or dot segments. */
export function workPath(path: string): string {
  const rel = path.trim().replace(/^work\//, "");
  const parts = rel.split("/");
  if (!rel || parts.some((p) => !p.trim() || p === "." || p === "..")) throw new WorkError(`${path}: not a valid path under work/.`);
  if (!rel.toLowerCase().endsWith(".md")) throw new WorkError(`${path}: work files are Markdown; end the name in .md.`);
  return parts.map((p) => p.trim()).join("/");
}

type Saved = { file: number; path: string; rev: number; changed: boolean };

/**
 * Writes a new version of a work file. Over an existing file, `rev` must be its current version
 * (unless `rev` is "any", for an edit that already checked its base). Same content: no new version.
 */
export async function saveVersion(
  db: Sql,
  v: { matter: number; path: string; content: string; rev: number | "any" | undefined; author: Author; turn: number | null; task: number | null; summary: string | null; scopes: string[]; seenSeq: number },
): Promise<Saved> {
  return db.begin(async (tx) => {
    const sql = tx as unknown as Sql;
    let [file] = await sql<{ id: number }[]>`select id from work_file where matter = ${v.matter} and path = ${v.path} for update`;
    const [latest] = file
      ? await sql<{ n: number; content: string; scopes: string[]; seenSeq: number }[]>`
          select n, content, scopes, seen_seq as "seenSeq" from work_version where file = ${file.id} order by n desc limit 1`
      : [];
    if (latest) {
      if (v.rev === undefined) throw new WorkError(`work/${v.path} already exists (rev ${latest.n}). Read it and pass { rev: ${latest.n} } to replace it, or use edit().`);
      if (v.rev !== "any" && v.rev !== latest.n) throw new WorkError(`work/${v.path} changed since rev ${v.rev}: it is at rev ${latest.n} now. Read it again before writing.`);
      if (latest.content === v.content) return { file: file!.id, path: v.path, rev: latest.n, changed: false };
    }
    if (!file) [file] = await sql<{ id: number }[]>`insert into work_file (matter, path, task) values (${v.matter}, ${v.path}, ${v.task}) returning id`;
    const n = (latest?.n ?? 0) + 1;
    // A person's edit does not consult the library: it keeps what the version it edits depended on.
    const scopes = v.author.kind === "person" ? (latest?.scopes ?? []) : v.scopes;
    const seenSeq = v.author.kind === "person" ? (latest?.seenSeq ?? 0) : v.seenSeq;
    await sql`
      insert into work_version (file, n, content, author_kind, author_person, author_task, turn, summary, scopes, seen_seq)
      values (${file!.id}, ${n}, ${v.content}, ${v.author.kind}, ${v.author.kind === "person" ? v.author.person : null},
        ${v.author.kind === "task" ? v.author.task : null}, ${v.turn}, ${v.summary}, ${scopes}, ${seenSeq})`;
    await sql`update matter set updated_at = now() where id = ${v.matter}`;
    return { file: file!.id, path: v.path, rev: n, changed: true };
  });
}

export async function latestContent(db: Sql, matter: number, path: string): Promise<{ file: number; rev: number; content: string } | null> {
  const [row] = await db<{ file: number; rev: number; content: string }[]>`
    select f.id as file, v.n as rev, v.content from work_file f join work_version v on v.file = f.id
    where f.matter = ${matter} and f.path = ${path} order by v.n desc limit 1`;
  return row ?? null;
}

type FileRow = {
  id: number;
  path: string;
  rev: number;
  updatedAt: Date;
  authorKind: string;
  personName: string | null;
  taskN: number | null;
  fileTaskN: number | null;
  isResult: boolean;
  title: string | null;
  scopes: string[];
  seenSeq: number;
};

/** The matter's work files as `viewer` sees them, staleness included. `only`: one file. */
export async function workFiles(db: Sql, matter: number, viewer: number, only?: number): Promise<WorkFile[]> {
  const rows = await db<FileRow[]>`
    select f.id, f.path, v.n as rev, v.created_at as "updatedAt", v.author_kind as "authorKind", p.name as "personName",
      t.n as "taskN", ft.n as "fileTaskN", v.scopes, v.seen_seq as "seenSeq",
      trim(substring(v.content from '(?n)^#[ \t]+(.+)$')) as title,
      exists (select 1 from mention m where m.file = f.id) as "isResult"
    from work_file f
    join lateral (select * from work_version where file = f.id order by n desc limit 1) v on true
    left join person p on p.id = v.author_person
    left join task t on t.id = v.author_task
    left join task ft on ft.id = f.task
    where f.matter = ${matter} ${only === undefined ? db`` : db`and f.id = ${only}`}
    order by v.created_at desc`;
  const stale = await staleness(db, viewer, rows);
  return rows.map((r) => ({
    id: r.id,
    path: r.path,
    title: r.title || null,
    rev: r.rev,
    updatedAt: r.updatedAt.toISOString(),
    author: authorName(r.authorKind, r.personName, r.taskN),
    isResult: r.isResult,
    stale: stale.get(r.id) ?? null,
    task: r.fileTaskN === null ? null : `T${r.fileTaskN}`,
  }));
}

export function authorName(kind: string, person: string | null, taskN: number | null): string {
  if (kind === "person") return person ?? "Pessoa";
  if (kind === "task") return `Tarefa T${taskN}`;
  return "Agente";
}

export async function workVersions(db: Sql, file: number): Promise<WorkVersion[]> {
  const rows = await db<{ n: number; content: string; authorKind: string; personName: string | null; taskN: number | null; summary: string | null; createdAt: Date }[]>`
    select v.n, v.content, v.author_kind as "authorKind", p.name as "personName", t.n as "taskN", v.summary, v.created_at as "createdAt"
    from work_version v left join person p on p.id = v.author_person left join task t on t.id = v.author_task
    where v.file = ${file} order by v.n desc`;
  return rows.map((r) => ({ file, n: r.n, content: r.content, author: authorName(r.authorKind, r.personName, r.taskN), summary: r.summary, createdAt: r.createdAt.toISOString() }));
}

type Change = { seq: number; node: number; parent: number | null; kind: string; path: string; oldPath: string | null };

/**
 * Which files a later library change made stale, with a pt-BR reason. Only changes to what the
 * viewer can read count, so the reason never names a document they cannot see.
 */
async function staleness(db: Sql, viewer: number, rows: FileRow[]): Promise<Map<number, { reason: string }>> {
  const out = new Map<number, { reason: string }>();
  const scoped = rows.filter((r) => r.scopes.length);
  if (!scoped.length) return out;
  const since = Math.min(...scoped.map((r) => r.seenSeq));
  const [changes, nodes] = await Promise.all([
    db<Change[]>`
      select c.seq, c.node, n.parent, c.kind, c.path, c.old_path as "oldPath"
      from library_change c join node n on n.id = c.node where c.seq > ${since} order by c.seq`,
    visibleNodes(db, viewer),
  ]);
  if (!changes.length) return out;
  const visible = new Set(nodes.map((n) => n.id));
  const seen = changes.filter((c) => visible.has(c.node) || (c.parent !== null && visible.has(c.parent)));
  for (const r of scoped) {
    const hit = seen.findLast((c) => c.seq > r.seenSeq && r.scopes.some((s) => under(c.path, s) || (c.oldPath !== null && under(c.oldPath, s))));
    if (hit) out.set(r.id, { reason: reasonOf(hit) });
  }
  return out;
}

/** Whether a node path (without "library/") falls under a scope address. */
export function under(path: string, scope: string): boolean {
  const address = `library/${path}`;
  return scope === "library" || address === scope || address.startsWith(`${scope}/`);
}

export function reasonOf(c: { kind: string; path: string; oldPath: string | null }): string {
  const name = c.path.split("/").at(-1)!;
  const folder = c.path.split("/").slice(0, -1).join("/");
  const where = folder ? ` em ${folder.split("/").at(-1)}` : " na base de conhecimento";
  switch (c.kind) {
    case "added":
      return `entrou ${name}${where}`;
    case "version":
      return `nova versão de ${name}`;
    case "renamed":
      return `${c.oldPath?.split("/").at(-1) ?? name} foi renomeado para ${name}`;
    case "moved":
      return `${name} foi movido para ${folder || "a raiz da base de conhecimento"}`;
    case "archived":
      return `${name} foi arquivado`;
    default:
      return `${name} mudou`;
  }
}
