// A matter as the API returns it (docs/design.md, section 9): its messages, the agent's steps, work
// files, tasks and evidence, and the rows behind them.
import type { MatterItem, MatterState, Message, Step, Task } from "../api-types.ts";
import type { Sql } from "../db.ts";
import { evidenceOf } from "./evidence.ts";
import { workFiles } from "./work.ts";

/** Whether the lead agent of a matter is running in this process (set by the turn loop). */
export const leadRunning = new Set<string>();
export const runningKey = (org: string, matter: number) => `${org}:${matter}`;

type MatterRow = { id: number; title: string; owner: number; updatedAt: Date };

/** The matter if `person` owns it or it was shared with them. */
export async function matterFor(db: Sql, person: number, id: number): Promise<MatterRow | null> {
  if (!Number.isInteger(id)) return null;
  const [m] = await db<MatterRow[]>`
    select id, title, owner, updated_at as "updatedAt" from matter
    where id = ${id} and archived_at is null and (owner = ${person} or exists (select 1 from matter_share s where s.matter = matter.id and s.person = ${person}))`;
  return m ?? null;
}

export const matterItem = (org: string, m: MatterRow): MatterItem => ({ id: m.id, title: m.title, updatedAt: m.updatedAt.toISOString(), running: leadRunning.has(runningKey(org, m.id)) });

/** The matters a person owns or that were shared with them, newest first. */
export async function matterList(db: Sql, org: string, person: number): Promise<MatterItem[]> {
  const rows = await db<MatterRow[]>`
    select id, title, owner, updated_at as "updatedAt" from matter
    where archived_at is null and (owner = ${person} or exists (select 1 from matter_share s where s.matter = matter.id and s.person = ${person}))
    order by updated_at desc`;
  return rows.map((m) => matterItem(org, m));
}

type MessageRow = { id: number; seq: number; role: Message["role"]; text: string; author: string | null; turn: number | null; createdAt: Date; mentions: { file: number; version: number }[] };

export async function messages(db: Sql, matter: number, only?: number): Promise<Message[]> {
  const rows = await db<MessageRow[]>`
    select m.id, m.seq, m.role, m.text, p.name as author, m.turn, m.created_at as "createdAt",
      coalesce((select json_agg(json_build_object('file', x.file, 'version', x.version)) from mention x where x.message = m.id), '[]') as mentions
    from message m left join person p on p.id = m.author
    where m.matter = ${matter} ${only === undefined ? db`` : db`and m.id = ${only}`} order by m.seq`;
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

/** Appends a message to the conversation (seq taken under the matter's row lock) with its mentions. */
export async function addMessage(
  db: Sql,
  m: { matter: number; role: Message["role"]; text: string; author: number | null; turn: number | null; mentions?: { file: number; version: number }[] },
): Promise<Message> {
  const id = await db.begin(async (tx) => {
    const sql = tx as unknown as Sql;
    await sql`select id from matter where id = ${m.matter} for update`;
    const [row] = await sql<{ id: number }[]>`
      insert into message (matter, seq, role, text, author, turn)
      select ${m.matter}, coalesce(max(seq), 0) + 1, ${m.role}, ${m.text}, ${m.author}, ${m.turn} from message where matter = ${m.matter}
      returning id`;
    for (const x of m.mentions ?? []) {
      await sql`insert into mention (message, file, version) values (${row!.id}, ${x.file}, ${x.version}) on conflict do nothing`;
    }
    await sql`update matter set updated_at = now() where id = ${m.matter}`;
    return row!.id;
  });
  return (await messages(db, m.matter, id))[0]!;
}

type StepRow = { id: number; turn: number; taskN: number | null; seq: number; title: string; tools: string[]; docs: number[]; error: boolean; at: Date };

export async function steps(db: Sql, matter: number, only?: number): Promise<Step[]> {
  const rows = await db<StepRow[]>`
    select s.id, s.turn, k.n as "taskN", s.seq, s.title, s.tools, s.docs, s.error, s.at
    from step s join turn t on t.id = s.turn left join task k on k.id = t.task
    where t.matter = ${matter} ${only === undefined ? db`` : db`and s.id = ${only}`} order by s.at, s.id`;
  return rows.map(({ taskN, at, ...r }) => ({ ...r, task: taskN === null ? null : `T${taskN}`, at: at.toISOString() }));
}

type TaskRow = { id: number; n: number; title: string; state: Task["status"]; folder: string; step: string | null };

export async function tasks(db: Sql, matter: number, only?: number): Promise<Task[]> {
  const rows = await db<TaskRow[]>`
    select k.id, k.n, k.title, k.state, k.folder,
      (select s.title from step s join turn t on t.id = s.turn where t.task = k.id order by s.id desc limit 1) as step
    from task k where k.matter = ${matter} ${only === undefined ? db`` : db`and k.id = ${only}`} order by k.n`;
  return rows.map((r) => ({ id: `T${r.n}`, title: r.title, status: r.state, folder: r.folder, step: r.state === "running" ? r.step : null }));
}

/** Evidence ids a matter refers to: cited in it, or mentioned in its messages or work files. */
export async function matterEvidenceIds(db: Sql, matter: number): Promise<number[]> {
  const [texts, cited] = await Promise.all([
    db<{ text: string }[]>`
      select text from message where matter = ${matter}
      union all
      select v.content from work_file f join lateral (select content from work_version where file = f.id order by n desc limit 1) v on true where f.matter = ${matter}`,
    db<{ id: number }[]>`select id from evidence where matter = ${matter}`,
  ]);
  const ids = new Set(cited.map((r) => r.id));
  for (const r of texts) for (const m of r.text.matchAll(/\[\[E(\d+)(?:\|[^\]]*)?\]\]/g)) ids.add(Number(m[1]));
  return [...ids].sort((a, b) => a - b);
}

// The parts are independent, so they are asked at once: the database is a round trip away.
export async function matterState(db: Sql, org: string, person: number, m: MatterRow): Promise<MatterState> {
  const [[last], msgs, stepList, files, taskList, evidence] = await Promise.all([
    db<{ seq: number | null }[]>`select max(seq) as seq from matter_event where matter = ${m.id}`,
    messages(db, m.id),
    steps(db, m.id),
    workFiles(db, m.id, person),
    tasks(db, m.id),
    matterEvidenceIds(db, m.id).then((ids) => evidenceOf(db, org, person, ids)),
  ]);
  return { matter: matterItem(org, m), messages: msgs, steps: stepList, files, tasks: taskList, evidence, lastEvent: last?.seq ?? 0 };
}
