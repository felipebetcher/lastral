// Tasks: subagents of a matter's lead, depth 1. Each works in work/tasks/T<n> <title>/ with the lead's
// tools minus `task`, starting from brief.md and ending with report.md. At most 8 run per matter.
// A task that ends while the lead is not waiting for it tells the lead with a notice (which starts a
// lead turn when the lead is idle).
import type { Task } from "../api-types.ts";
import { dbOf, type Sql } from "../db.ts";
import { emit } from "../matters/events.ts";
import { addMessage, tasks as taskList } from "../matters/state.ts";
import { latestContent, saveVersion, workFiles } from "../matters/work.ts";
import type { TaskApi } from "./host.ts";
import { ToolError, type ToolContext } from "./tools/context.ts";
import { deliver, stop, type AgentRef } from "./turn.ts";

export const maxRunning = 8;
const waitMs = 240_000;

/** Tasks some task.wait is waiting for: their end needs no notice. */
const awaited = new Set<number>();

type Row = { id: number; n: number; title: string; folder: string; state: Task["status"]; effort: string; report: { summary?: string; error?: string } | null };

type Report = { id: string; status: Task["status"]; summary: string; files: string[]; evidence: string[] };

const efforts = ["low", "medium", "high"] as const;
type Effort = (typeof efforts)[number];

function agentOf(lead: AgentRef, t: Row): AgentRef {
  return { org: lead.org, matter: lead.matter, task: { id: t.id, n: t.n, folder: t.folder, effort: (efforts as readonly string[]).includes(t.effort) ? (t.effort as Effort) : "medium" } };
}

async function taskRow(db: Sql, matter: number, id: string): Promise<Row> {
  const n = Number(/^T(\d+)$/.exec(String(id).trim())?.[1]);
  const [t] = Number.isInteger(n) ? await db<Row[]>`select id, n, title, folder, state, effort, report from task where matter = ${matter} and n = ${n}` : [];
  if (!t) throw new ToolError(`${id}: no such task.`);
  return t;
}

async function announce(db: Sql, org: string, matter: number, id: number) {
  const [task] = await taskList(db, matter, id);
  if (task) await emit(db, org, matter, { kind: "task", task });
}

export function taskApi(lead: AgentRef, c: ToolContext): TaskApi {
  const db = c.db;
  return {
    async start(t) {
      const title = String(t?.title ?? "").trim();
      const brief = String(t?.brief ?? "").trim();
      if (!title || !brief) throw new ToolError("task.start({ title, brief }): both are required.");
      const scope = Array.isArray(t.scope) ? t.scope.map(String) : null;
      const effort: Effort = (efforts as readonly string[]).includes(String(t.effort)) ? (t.effort as Effort) : "medium";
      const row = await db.begin(async (tx) => {
        const sql = tx as unknown as Sql;
        await sql`select id from matter where id = ${c.matter} for update`;
        const running = (await sql<{ running: number }[]>`
          select count(*)::int as running from task where matter = ${c.matter} and state in ('queued', 'running')`)[0]!.running;
        if (running >= maxRunning) throw new ToolError(`${running} tasks are running; at most ${maxRunning} run at once. Wait for some with task.wait().`);
        const n = (await sql<{ n: number }[]>`select coalesce(max(n), 0) + 1 as n from task where matter = ${c.matter}`)[0]!.n;
        const folder = `tasks/T${n} ${title.replaceAll("/", "∕").slice(0, 60).trim()}`;
        const [r] = await sql<Row[]>`
          insert into task (matter, n, title, brief, folder, scope, effort, state)
          values (${c.matter}, ${n}, ${title}, ${brief}, ${folder}, ${scope}, ${effort}, 'running')
          returning id, n, title, folder, state, effort, report`;
        return r!;
      });
      const content = `# T${row.n} ${title}\n\n${brief}\n${scope?.length ? `\n## Escopo\n\n${scope.map((s) => `- [[${s}]]`).join("\n")}\n` : ""}`;
      const saved = await saveVersion(db, { matter: c.matter, path: `${row.folder}/brief.md`, content, rev: undefined, author: { kind: "agent" }, turn: c.turn, task: row.id, summary: null, scopes: [], seenSeq: c.seenSeq });
      await announce(db, lead.org, c.matter, row.id);
      const [file] = await workFiles(db, c.matter, c.person, saved.file);
      if (file) await emit(db, lead.org, c.matter, { kind: "file", file });
      deliver(agentOf(lead, row), c.person, {
        text: `You are task T${row.n}. Your folder is work/${row.folder}/ (write only there; end with work/${row.folder}/report.md).\n\nBrief:\n\n${brief}${scope?.length ? `\n\nScope: ${scope.join(", ")}` : ""}`,
      });
      return { id: `T${row.n}`, folder: `work/${row.folder}/` };
    },

    async wait(ids) {
      const rows = ids?.length
        ? await Promise.all(ids.map((id) => taskRow(db, c.matter, id)))
        : await db<Row[]>`select id, n, title, folder, state, effort, report from task where matter = ${c.matter} and state in ('queued', 'running')`;
      for (const r of rows) awaited.add(r.id);
      try {
        const until = Date.now() + waitMs;
        let now = rows;
        while (Date.now() < until && now.some((r) => r.state === "queued" || r.state === "running")) {
          await Bun.sleep(1500);
          now = rows.length ? await db<Row[]>`select id, n, title, folder, state, effort, report from task where id = any(${rows.map((r) => r.id)}) order by n` : [];
        }
        return Promise.all(now.map((r) => reportOf(db, c.matter, r)));
      } finally {
        for (const r of rows) awaited.delete(r.id);
      }
    },

    async send(id, message) {
      const t = await taskRow(db, c.matter, id);
      if (t.state === "cancelled") throw new ToolError(`${id} was cancelled.`);
      if (t.state !== "running") {
        await db`update task set state = 'running', ended_at = null where id = ${t.id}`;
        await announce(db, lead.org, c.matter, t.id);
      }
      deliver(agentOf(lead, t), c.person, { text: `Message from the lead agent:\n\n${String(message)}` });
    },

    async cancel(id) {
      const t = await taskRow(db, c.matter, id);
      await db`update task set state = 'cancelled', ended_at = now() where id = ${t.id} and state in ('queued', 'running')`;
      stop(agentOf(lead, t));
      await announce(db, lead.org, c.matter, t.id);
    },
  };
}

async function reportOf(db: Sql, matter: number, t: Row): Promise<Report> {
  const files = await db<{ path: string }[]>`select path from work_file where matter = ${matter} and path like ${`${t.folder}/%`} order by path`;
  const report = await latestContent(db, matter, `${t.folder}/report.md`);
  const evidence = [...new Set([...(report?.content ?? "").matchAll(/\[\[(E\d+)\]\]/g)].map((m) => m[1]!))];
  const summary = t.report?.summary ?? t.report?.error ?? (t.state === "running" || t.state === "queued" ? "still running" : "");
  return { id: `T${t.n}`, status: t.state, summary, files: files.map((f) => `work/${f.path}`), evidence };
}

/** A task's agent stopped: its state follows from its report, and the lead hears of it. */
export async function taskEnded(a: AgentRef, person: number, cancelled: boolean) {
  if (!a.task || cancelled) return;
  const db = dbOf(a.org);
  const [t] = await db<Row[]>`select id, n, title, folder, state, effort, report from task where id = ${a.task.id}`;
  if (!t || t.state === "cancelled") return;
  const report = await latestContent(db, a.matter, `${t.folder}/report.md`);
  const state: Task["status"] = report ? "done" : t.report?.error ? "failed" : "partial";
  await db`update task set state = ${state}, ended_at = now() where id = ${t.id}`;
  await announce(db, a.org, a.matter, t.id);
  if (awaited.has(t.id)) return;
  const label = { done: "concluída", failed: "falhou", partial: "terminou sem relatório" }[state as "done" | "failed" | "partial"];
  const message = await addMessage(db, { matter: a.matter, role: "notice", text: `Tarefa T${t.n} "${t.title}": ${label}.`, author: null, turn: null });
  await emit(db, a.org, a.matter, { kind: "message", message });
  const r = await reportOf(db, a.matter, { ...t, state });
  deliver({ org: a.org, matter: a.matter, task: null }, person, {
    text: `[Platform notice] Task T${t.n} "${t.title}" ended: ${state}.${report ? ` Report: work/${t.folder}/report.md.` : ""} Summary: ${r.summary || "(none)"}`,
  });
}
