// The context block every lead turn starts with (appended, never edited): today's date, the work/
// tree with results and versions, what people changed in work files since the agent's last turn
// (with a diff), library changes since then, and the tasks.
import { createPatch } from "diff";
import type { Sql } from "../db.ts";
import { visibleNodes } from "../library/access.ts";
import { reasonOf, workFiles } from "../matters/work.ts";
import { tasks } from "../matters/state.ts";

const maxDiffLines = 60;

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
    const edits = await db<{ path: string; n: number; author: string; content: string; before: string | null }[]>`
      select f.path, v.n, p.name as author, v.content,
        (select content from work_version b where b.file = v.file and b.n = v.n - 1) as before
      from work_version v join work_file f on f.id = v.file join person p on p.id = v.author_person
      where f.matter = ${o.matter} and v.author_kind = 'person' and v.created_at > ${o.since.at} order by v.created_at`;
    if (edits.length) {
      out.push("Changed by people since your last turn:");
      for (const e of edits) {
        const patch = createPatch(`work/${e.path}`, e.before ?? "", e.content, "", "", { context: 1 }).split("\n").slice(4);
        const cut = patch.length > maxDiffLines ? [...patch.slice(0, maxDiffLines), `… ${patch.length - maxDiffLines} more diff lines: read the file.`] : patch;
        out.push(`  work/${e.path} → rev ${e.n} by ${e.author}:`, "```diff", ...cut, "```");
      }
    }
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
