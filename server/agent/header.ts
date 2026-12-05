// The context block every lead turn starts with (appended, never edited): today's date, the work/
// tree with results and versions, library changes since the agent's last turn, and the tasks.
import type { Sql } from "../db.ts";
import { visibleNodes } from "../library/access.ts";
import { reasonOf, workFiles } from "../matters/work.ts";
import { tasks } from "../matters/state.ts";

export async function turnHeader(db: Sql, o: { matter: number; person: number; since: { at: Date; seq: number } | null }): Promise<string> {
  const out = [`<turn_context>`, `Today: ${new Date().toISOString().slice(0, 10)}.`];
  const files = await workFiles(db, o.matter, o.person);
  const mentioned = await db<{ path: string; versions: number[] }[]>`
    select f.path, array_agg(distinct x.version order by x.version) as versions
    from mention x join work_file f on f.id = x.file where f.matter = ${o.matter} group by f.path`;
  const results = new Map(mentioned.map((r) => [r.path, r.versions]));
  if (files.length) {
    out.push("work/ files:");
    for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path, "pt-BR"))) {
      const shown = results.get(f.path);
      out.push(`  work/${f.path} — rev ${f.rev} by ${f.author}${shown ? `; result (mentioned at rev ${shown.join(", ")})` : ""}${f.stale ? `; stale: ${f.stale.reason}` : ""}`);
    }
  } else out.push("work/ is empty.");
  if (o.since) {
    const visible = new Map((await visibleNodes(db, o.person)).map((n) => [n.id, n]));
    const changes = await db<{ node: number; kind: string; path: string; oldPath: string | null }[]>`
      select node, kind, path, old_path as "oldPath" from library_change where seq > ${o.since.seq} order by seq`;
    const seen = changes.filter((c) => visible.has(c.node));
    if (seen.length) {
      out.push("Library changes since your last turn:");
      for (const c of seen) out.push(`  ${reasonOf(c)} (library/${c.path})`);
    }
  }
  const ts = await tasks(db, o.matter);
  if (ts.length) {
    out.push("Tasks:");
    for (const t of ts) out.push(`  ${t.id} "${t.title}" — ${t.status}${t.step ? ` (now: ${t.step})` : ""}; folder work/${t.folder}/`);
  }
  out.push("</turn_context>");
  return out.join("\n");
}
