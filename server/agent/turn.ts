// The agent loop of a matter's lead and of its tasks. A turn runs in the background of the process,
// not tied to any request: it streams Claude, runs each run_code call in the agent's VM as a step,
// appends the raw API history (thinking blocks replayed unchanged) and ends with the agent's message,
// shown only once every mention in it exists. Messages that arrive while an agent works reach it at
// its next tool result, or start its next turn.
import type Anthropic from "@anthropic-ai/sdk";
import { ai, MODEL } from "../ai.ts";
import type { MatterEvent } from "../api-types.ts";
import { changed } from "../bus.ts";
import { dbOf, type Sql } from "../db.ts";
import { emit } from "../matters/events.ts";
import { addMessage, leadRunning, runningKey, steps, tasks as taskList } from "../matters/state.ts";
import { workFiles } from "../matters/work.ts";
import { turnHeader } from "./header.ts";
import { hostFor, libraryMethods, taskMethods } from "./host.ts";
import { checkMentions } from "./mentions.ts";
import { leadSystem, taskSystem } from "./prompts.ts";
import { runCode } from "./repl/session.ts";
import { taskApi, taskEnded } from "./tasks.ts";
import { toolContext, type TaskRef } from "./tools/context.ts";

type Effort = "low" | "medium" | "high";

export type AgentRef = { org: string; matter: number; task: (TaskRef & { effort: Effort }) | null };

/** What reaches an agent: a person's message, a notice from the platform, a task's brief, the lead's message to a task. */
export type Inbound = { text: string };

type Live = { inbox: Inbound[]; abort: AbortController };
const live = new Map<string, Live>();
const keyOf = (a: AgentRef) => `${a.org}:${a.matter}:${a.task?.id ?? 0}`;

export const limits = { rounds: 60, mentionRetries: 3, outputChars: 30_000, maxTokens: 64_000 };

const runCodeTool: Anthropic.Tool = {
  name: "run_code",
  description:
    "Runs TypeScript in this matter's persistent sandbox, where the library and workspace functions of the system prompt are globals. Use top-level await. The last expression's value and console.log lines are the output; images and PDFs read with read(\"files/…\") are shown after it.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string", description: "A short pt-BR progress line a person reads, e.g. \"Lendo a cláusula de vigência do 014\"." },
      code: { type: "string", description: "The TypeScript to run." },
    },
    required: ["title", "code"],
  },
};

/** Whether an agent is working now. */
export const isRunning = (a: AgentRef) => live.has(keyOf(a));

/**
 * Gives an agent something to work on: it starts a turn now, or, when the agent is working, joins
 * what it reads at its next tool result (or its next turn). `person` is whose access it acts with.
 */
export function deliver(a: AgentRef, person: number, inbound: Inbound) {
  const had = live.get(keyOf(a));
  if (had) {
    had.inbox.push(inbound);
    return;
  }
  const l: Live = { inbox: [inbound], abort: new AbortController() };
  live.set(keyOf(a), l);
  if (!a.task) {
    leadRunning.add(runningKey(a.org, a.matter));
    changed(a.org, "matters");
  }
  void (async () => {
    try {
      while (l.inbox.length && !l.abort.signal.aborted) {
        const batch = l.inbox.splice(0);
        await turn(a, person, batch, l);
      }
    } finally {
      live.delete(keyOf(a));
      if (!a.task) {
        leadRunning.delete(runningKey(a.org, a.matter));
        changed(a.org, "matters");
      } else await taskEnded(a, person, l.abort.signal.aborted).catch((e) => console.error("task end failed", e));
    }
  })();
}

/** Stops an agent (a cancelled task): its model call is aborted and no further turn starts. */
export function stop(a: AgentRef) {
  live.get(keyOf(a))?.abort.abort();
}

type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

async function turn(a: AgentRef, person: number, inbound: Inbound[], l: Live) {
  const db = dbOf(a.org);
  const taskId = a.task?.id ?? null;
  const send = (event: MatterEvent) => emit(db, a.org, a.matter, event);
  // A turn left running by a process that stopped is over.
  await db`update turn set state = 'failed', error = 'interrompido', ended_at = now()
    where matter = ${a.matter} and task is not distinct from ${taskId} and state = 'running'`;
  const [prev] = await db<{ at: Date; seq: number }[]>`
    select started_at as at, seen_seq as seq from turn where matter = ${a.matter} and task is not distinct from ${taskId} order by id desc limit 1`;
  const seenSeq = (await db<{ seq: number }[]>`select coalesce(max(seq), 0)::bigint as seq from library_change`)[0]!.seq;
  const turnId = (await db<{ id: number }[]>`
    insert into turn (matter, task, person, seen_seq) values (${a.matter}, ${taskId}, ${person}, ${seenSeq}) returning id`)[0]!.id;
  if (!a.task) await send({ kind: "turn", turn: turnId, state: "running" });
  const scopes = new Set<string>();
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const history = await loadHistory(db, a.matter, taskId);
  let nextSeq = history.length ? history.at(-1)!.seq + 1 : 1;
  const append = async (role: "user" | "assistant", content: Anthropic.ContentBlockParam[]) => {
    await db`insert into api_message (matter, task, seq, role, content, turn)
      values (${a.matter}, ${taskId}, ${nextSeq++}, ${role}, ${db.json(content as never)}, ${turnId})`;
    history.push({ seq: nextSeq - 1, role, content });
  };
  let hadCalls = history.some((m) => m.role === "assistant" && m.content.some((b) => b.type === "tool_use"));
  const ctx = () => toolContext({ db, org: a.org, person, matter: a.matter, task: a.task, turn: turnId, seenSeq, scopes });
  try {
    const first: Anthropic.ContentBlockParam[] = [...dangling(history)];
    first.push({ type: "text", text: a.task ? `Today: ${new Date().toISOString().slice(0, 10)}.` : await turnHeader(db, { matter: a.matter, person, since: prev ?? null }) });
    for (const m of inbound) first.push({ type: "text", text: m.text });
    await append("user", first);
    let retries = 0;
    let done = false;
    for (let round = 0; round < limits.rounds && !done; round++) {
      if (l.abort.signal.aborted) throw new Error("cancelada");
      const msg = await callModel(a, history.map((m) => ({ role: m.role, content: m.content })), l.abort.signal, (text) => {
        if (!a.task) void send({ kind: "delta", turn: turnId, text });
      });
      usage.input += msg.usage.input_tokens;
      usage.output += msg.usage.output_tokens;
      usage.cacheRead += msg.usage.cache_read_input_tokens ?? 0;
      usage.cacheWrite += msg.usage.cache_creation_input_tokens ?? 0;
      await append("assistant", msg.content as Anthropic.ContentBlockParam[]);
      const uses = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
      if (uses.length) {
        const results: Anthropic.ContentBlockParam[] = [];
        for (const u of uses) {
          results.push(await runTool(a, ctx(), turnId, u, hadCalls, msg.stop_reason === "max_tokens"));
          hadCalls = true;
        }
        for (const m of l.inbox.splice(0)) results.push({ type: "text", text: m.text });
        await append("user", results);
        continue;
      }
      if (msg.stop_reason === "refusal") throw new Error("o modelo recusou continuar esta solicitação");
      const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
      const checked = await checkMentions(ctx(), text);
      if (checked.errors.length && retries < limits.mentionRetries) {
        retries++;
        await append("user", [{ type: "text", text: `Your message was not shown, because of its mentions: ${checked.errors.join(" ")} Fix them and send the message again.` }]);
        continue;
      }
      done = true;
      if (a.task) await db`update task set report = coalesce(report, '{}'::jsonb) || ${db.json({ summary: text } as never)} where id = ${a.task.id}`;
      else {
        const message = await addMessage(db, { matter: a.matter, role: "agent", text: text || "(sem resposta)", author: null, turn: turnId, mentions: checked.files });
        await send({ kind: "message", message });
        // A file a message mentions is a result now.
        for (const f of checked.files) {
          const [file] = await workFiles(db, a.matter, person, f.file);
          if (file) await send({ kind: "file", file });
        }
      }
    }
    if (!done) throw new Error(`parou após ${limits.rounds} rodadas sem concluir`);
    await finishTurn(db, turnId, "done", null, scopes, usage);
    if (!a.task) await send({ kind: "turn", turn: turnId, state: "done" });
  } catch (e) {
    const error = (e as Error).message;
    if (!l.abort.signal.aborted) console.error(`turn ${turnId} failed`, e);
    await finishTurn(db, turnId, "failed", error, scopes, usage);
    if (!a.task) {
      await send({ kind: "turn", turn: turnId, state: "failed", error });
      const message = await addMessage(db, { matter: a.matter, role: "notice", text: "O agente parou antes de terminar. Envie uma mensagem para ele continuar.", author: null, turn: turnId });
      await send({ kind: "message", message });
    } else if (!l.abort.signal.aborted) {
      await db`update task set report = coalesce(report, '{}'::jsonb) || ${db.json({ error } as never)} where id = ${a.task.id}`;
    }
  }
}

async function finishTurn(db: Sql, id: number, state: "done" | "failed", error: string | null, scopes: Set<string>, usage: Usage) {
  await db`update turn set state = ${state}, error = ${error}, scopes = ${[...scopes]}, usage = ${db.json(usage)}, ended_at = now() where id = ${id}`;
}

type Stored = { seq: number; role: "user" | "assistant"; content: Anthropic.ContentBlockParam[] };

async function loadHistory(db: Sql, matter: number, task: number | null): Promise<Stored[]> {
  return [
    ...(await db<Stored[]>`
      select seq, role, content from api_message where matter = ${matter} and task is not distinct from ${task} order by seq`),
  ];
}

/** Results for tool calls a stopped process never answered: the history stays valid, and only grows. */
function dangling(history: Stored[]): Anthropic.ToolResultBlockParam[] {
  const last = history.at(-1);
  if (last?.role !== "assistant") return [];
  return last.content.flatMap((b) => (b.type === "tool_use" ? [{ type: "tool_result" as const, tool_use_id: b.id, content: "Interrupted: the platform restarted before this call finished.", is_error: true }] : []));
}

async function callModel(a: AgentRef, messages: Anthropic.MessageParam[], signal: AbortSignal, onText: (text: string) => void): Promise<Anthropic.Message> {
  const effort: Effort = a.task ? a.task.effort : "high";
  const stream = ai().messages.stream(
    {
      model: MODEL,
      max_tokens: limits.maxTokens,
      system: [{ type: "text", text: a.task ? taskSystem : leadSystem, cache_control: { type: "ephemeral" } }],
      tools: [runCodeTool],
      messages,
      output_config: { effort },
      // Caches the conversation up to its last block, so each round reads the rounds before it.
      cache_control: { type: "ephemeral" },
    },
    { signal },
  );
  // The text so far of this model call; sent at most every 150 ms.
  let text = "";
  let sentAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    sentAt = Date.now();
    onText(text);
  };
  stream.on("text", (delta) => {
    text += delta;
    if (timer) return;
    timer = setTimeout(flush, Math.max(0, 150 - (Date.now() - sentAt)));
  });
  try {
    return await stream.finalMessage();
  } finally {
    if (timer) {
      clearTimeout(timer);
      flush();
    }
  }
}

async function runTool(a: AgentRef, c: ReturnType<typeof toolContext>, turnId: number, u: Anthropic.ToolUseBlock, hadCalls: boolean, truncated: boolean): Promise<Anthropic.ToolResultBlockParam> {
  const input = (u.input ?? {}) as { title?: unknown; code?: unknown };
  const code = typeof input.code === "string" ? input.code : "";
  const title = (typeof input.title === "string" && input.title.trim()) || /^\s*\/\/\s*(.+)/.exec(code)?.[1]?.trim() || "Consulta";
  let output: string;
  let error = false;
  if (u.name !== "run_code" || !code || truncated) {
    output = truncated ? "The call was cut off by the output limit; nothing ran. Send it again, shorter." : "run_code({ title, code }) is the only tool.";
    error = true;
  } else {
    const ran = await runCode(keyOf(a), a.task ? libraryMethods : [...libraryMethods, ...taskMethods], hostFor(c, a.task ? null : taskApi(a, c)), code, hadCalls);
    const parts: string[] = [];
    if (ran.reset) parts.push("Note: the sandbox was restarted since your last call; variables from earlier calls are gone.");
    parts.push(...ran.logs);
    if (ran.ok) {
      const shown = show(ran.value);
      if (shown) parts.push(shown);
    } else {
      parts.push(/^\w*Error\b/.test(ran.error) ? ran.error : `Error: ${ran.error}`);
      error = true;
    }
    output = parts.join("\n") || "(no output)";
  }
  if (output.length > limits.outputChars) output = `${output.slice(0, limits.outputChars)}\n… output cut at ${limits.outputChars} characters; print less, or read in parts.`;
  const db = c.db;
  const id = (await db<{ id: number }[]>`
    insert into step (turn, seq, title, code, output, error, tools, docs)
    select ${turnId}, coalesce(max(seq), 0) + 1, ${title.slice(0, 200)}, ${code}, ${output}, ${error}, ${c.tools}::text[], ${[...c.docs]}::bigint[]
    from step where turn = ${turnId}
    returning id`)[0]!.id;
  const [step] = await steps(db, a.matter, id);
  if (step) await emit(db, a.org, a.matter, { kind: "step", step });
  if (a.task) {
    const [task] = await taskList(db, a.matter, a.task.id);
    if (task) await emit(db, a.org, a.matter, { kind: "task", task });
  }
  const content: Anthropic.ToolResultBlockParam["content"] = [{ type: "text", text: output }, ...c.pictures];
  return { type: "tool_result", tool_use_id: u.id, content, is_error: error || undefined };
}

function show(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}
