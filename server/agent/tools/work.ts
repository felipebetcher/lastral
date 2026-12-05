// The agent's side of work files: tree("work"), read("work/…"), write and edit. A task writes only
// in its own folder; every write is checked for mentions that do not exist.
import { emit } from "../../matters/events.ts";
import { latestContent, saveVersion, workFiles, workPath, WorkError } from "../../matters/work.ts";
import { checkMentions } from "../mentions.ts";
import { ToolError, type ToolContext } from "./context.ts";

export async function workTree(c: ToolContext, path: string): Promise<string> {
  const prefix = path === "work" ? "" : `${path.slice("work/".length)}/`;
  const files = (await workFiles(c.db, c.matter, c.person)).filter((f) => f.path.startsWith(prefix)).sort((a, b) => a.path.localeCompare(b.path, "pt-BR"));
  if (!files.length) return prefix ? `${path}: not found.` : "work/  (empty)";
  return [
    `${path}/`,
    ...files.map((f) => `  ${f.path.slice(prefix.length)}  (rev ${f.rev} · ${f.author}${f.isResult ? " · result" : ""}${f.stale ? ` · stale: ${f.stale.reason}` : ""})`),
  ].join("\n");
}

export async function readWork(c: ToolContext, path: string, opts: { lines?: [number, number] } = {}): Promise<string> {
  const rel = asPath(path);
  const f = await latestContent(c.db, c.matter, rel);
  if (!f) throw new ToolError(`work/${rel}: not found.`);
  const lines = f.content.split("\n");
  const [from, to] = opts.lines ?? [1, lines.length];
  const shown = lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(4)}  ${l}`);
  return [`work/${rel}  (rev ${f.rev}, ${lines.length} lines)`, ...shown].join("\n");
}

export async function writeWork(c: ToolContext, path: string, content: string, opts: { rev?: number; summary?: string } = {}) {
  if (typeof content !== "string") throw new ToolError("write(path, content): content is the file's Markdown text.");
  const rel = writable(c, path);
  await mentionsExist(c, content);
  return save(c, rel, content, opts.rev, opts.summary ?? null);
}

export async function editWork(c: ToolContext, path: string, change: { old: string; new: string; summary?: string }) {
  if (typeof change?.old !== "string" || typeof change?.new !== "string") throw new ToolError("edit(path, { old, new }): both are strings.");
  const rel = writable(c, path);
  const f = await latestContent(c.db, c.matter, rel);
  if (!f) throw new ToolError(`work/${rel}: not found; create it with write().`);
  const count = f.content.split(change.old).length - 1;
  if (count !== 1) throw new ToolError(`work/${rel}: \`old\` occurs ${count} times (rev ${f.rev}); it must occur exactly once. Include more surrounding text.`);
  const content = f.content.replace(change.old, () => change.new);
  await mentionsExist(c, content);
  return save(c, rel, content, f.rev, change.summary ?? null);
}

async function save(c: ToolContext, rel: string, content: string, rev: number | undefined, summary: string | null) {
  try {
    const saved = await saveVersion(c.db, {
      matter: c.matter,
      path: rel,
      content,
      rev,
      author: c.task ? { kind: "task", task: c.task.id } : { kind: "agent" },
      turn: c.turn,
      task: c.task?.id ?? null,
      summary,
      scopes: [...c.scopes],
      seenSeq: c.seenSeq,
    });
    if (saved.changed) {
      const [file] = await workFiles(c.db, c.matter, c.person, saved.file);
      if (file) await emit(c.db, c.org, c.matter, { kind: "file", file });
    }
    return { path: `work/${saved.path}`, rev: saved.rev };
  } catch (e) {
    if (e instanceof WorkError) throw new ToolError(e.message);
    throw e;
  }
}

function asPath(path: string): string {
  if (typeof path !== "string" || !path.startsWith("work/")) throw new ToolError(`${path}: work files live under work/.`);
  try {
    return workPath(path);
  } catch (e) {
    throw new ToolError((e as Error).message);
  }
}

function writable(c: ToolContext, path: string): string {
  const rel = asPath(path);
  if (c.task && !rel.startsWith(`${c.task.folder}/`)) throw new ToolError(`${path}: a task writes only in its own folder, work/${c.task.folder}/.`);
  return rel;
}

async function mentionsExist(c: ToolContext, content: string) {
  const checked = await checkMentions(c, content);
  if (checked.errors.length) throw new ToolError(`Nothing was written: ${checked.errors.join(" ")}`);
}
