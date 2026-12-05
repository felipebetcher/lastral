// Assunto, the research mode (docs/design.md, section 10): the conversation in the centre, followed
// live from the matter's events, and its work on the right (`Panel`).
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { api, message, type MatterEvent, type MatterItem, type MatterState, type Message, type Step, type Task, type WorkFile } from "./api.ts";
import { MatterContext, useApp, type MatterLinks } from "./context.tsx";
import { ago, plural, workTitle } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Markdown } from "./Markdown.tsx";
import { Panel, type PanelState } from "./Panel.tsx";
import { go, href } from "./router.ts";

type Live = {
  state: MatterState;
  running: boolean;
  /** The agent's text as it streams, per turn, until its message arrives. */
  deltas: Record<number, string>;
  failure: string | null;
};

type Action = { kind: "load"; state: MatterState } | { kind: "event"; event: MatterEvent; seq: number | null } | { kind: "sent"; message: Message };

function upsert<T>(list: T[], item: T, same: (a: T) => boolean): T[] {
  const i = list.findIndex(same);
  if (i < 0) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

function reduce(live: Live | null, action: Action): Live | null {
  if (action.kind === "load") return { state: action.state, running: action.state.matter.running, deltas: {}, failure: null };
  if (!live) return live;
  const s = live.state;
  if (action.kind === "sent") return { ...live, running: true, failure: null, state: { ...s, messages: upsert(s.messages, action.message, (m) => m.id === action.message.id) } };
  const { event, seq } = action;
  // Events the snapshot already holds come again when the stream starts from the beginning.
  if (seq !== null && seq <= s.lastEvent) return live;
  const state = seq !== null ? { ...s, lastEvent: seq } : s;
  switch (event.kind) {
    case "message": {
      const deltas = { ...live.deltas };
      if (event.message.role === "agent" && event.message.turn !== null) delete deltas[event.message.turn];
      return { ...live, deltas, state: { ...state, messages: upsert(state.messages, event.message, (m) => m.id === event.message.id) } };
    }
    case "step":
      return { ...live, state: { ...state, steps: upsert(state.steps, event.step, (x) => x.id === event.step.id) } };
    case "file":
      return { ...live, state: { ...state, files: upsert(state.files, event.file, (f) => f.id === event.file.id) } };
    case "task":
      return { ...live, state: { ...state, tasks: upsert(state.tasks, event.task, (t) => t.id === event.task.id) } };
    case "evidence":
      return { ...live, state: { ...state, evidence: upsert(state.evidence, event.evidence, (e) => e.id === event.evidence.id) } };
    case "delta":
      // Each delta carries the whole text of the current model call so far.
      return { ...live, state, deltas: { ...live.deltas, [event.turn]: event.text } };
    case "turn": {
      if (event.state === "running") return { ...live, state, running: true, failure: null };
      const deltas = { ...live.deltas };
      delete deltas[event.turn];
      return { ...live, state, deltas, running: false, failure: event.state === "failed" ? (event.error ?? "O agente parou com um erro.") : null };
    }
  }
}

const KINDS = ["message", "step", "turn", "file", "task", "evidence", "delta"] as const;

export function MatterScreen({ id, onChanged }: { id: number; onChanged(): void }) {
  const app = useApp();
  const [live, dispatch] = useReducer(reduce, null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<PanelState>({ tab: "results", file: null, version: null });

  useEffect(() => {
    let source: EventSource | null = null;
    let closed = false;
    api<MatterState>(`/matters/${id}`).then(
      (state) => {
        if (closed) return;
        dispatch({ kind: "load", state });
        // The newest result opens beside the conversation: it is what the matter produced.
        const newest = state.files.filter((f) => f.isResult).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
        if (newest) setPanel({ tab: "results", file: newest.id, version: null });
        // EventSource reconnects by itself and sends Last-Event-ID, so the stream resumes.
        source = new EventSource(`/api/matters/${id}/events`);
        const onEvent = (e: MessageEvent) => {
          let event: MatterEvent;
          try {
            event = JSON.parse(e.data);
          } catch {
            return;
          }
          dispatch({ kind: "event", event, seq: e.lastEventId ? Number(e.lastEventId) : null });
          if (event.kind === "turn") onChanged();
        };
        for (const k of KINDS) source.addEventListener(k, onEvent);
      },
      (err) => setError(message(err)),
    );
    return () => {
      closed = true;
      source?.close();
    };
    // `onChanged` only refreshes the sidebar; the stream is the matter's.
  }, [id]);

  const send = async (text: string) => {
    try {
      const r = await api<{ message: Message }>(`/matters/${id}/messages`, { body: { text } });
      dispatch({ kind: "sent", message: r.message });
      onChanged();
    } catch (err) {
      app.notify(message(err), "danger");
      throw err;
    }
  };

  const state = live?.state;
  const links: MatterLinks = useMemo(
    () => ({
      evidence: (eid: string) => state?.evidence.find((e) => e.id === eid),
      openWork: (path: string) => {
        const file = state?.files.find((f) => f.path === path || f.path === path.replace(/^\//, ""));
        if (file) setPanel({ tab: "results", file: file.id, version: null });
        else app.notify("Arquivo de trabalho não encontrado.");
      },
    }),
    [state?.evidence, state?.files, app],
  );

  if (error)
    return (
      <p className="empty-screen">
        {error} <a href={href({ screen: "new-matter" })}>Começar um assunto</a>
      </p>
    );
  if (!live || !state) return <p className="empty-screen k-loading">Carregando o assunto…</p>;

  return (
    <MatterContext.Provider value={links}>
      <div className="matter">
        <Conversation live={live} onSend={send} onOpenFile={(file, version) => setPanel({ tab: "results", file, version })} />
        <Panel matterId={id} state={state} panel={panel} onPanel={setPanel} onSend={send} />
      </div>
    </MatterContext.Provider>
  );
}

function Conversation({ live, onSend, onOpenFile }: { live: Live; onSend(text: string): Promise<void>; onOpenFile(file: number, version: number): void }) {
  const { state, running, deltas, failure } = live;
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  const messages = useMemo(() => [...state.messages].sort((a, b) => a.seq - b.seq), [state.messages]);
  const stepsByTurn = useMemo(() => {
    const map = new Map<number, Step[]>();
    for (const s of state.steps) {
      if (s.task !== null) continue;
      const list = map.get(s.turn) ?? [];
      list.push(s);
      map.set(s.turn, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.seq - b.seq);
    return map;
  }, [state.steps]);
  const answered = new Set(messages.filter((m) => m.role === "agent" && m.turn !== null).map((m) => m.turn!));
  const liveTurns = [...new Set([...stepsByTurn.keys(), ...Object.keys(deltas).map(Number)])].filter((t) => !answered.has(t)).sort((a, b) => a - b);
  const files = new Map(state.files.map((f) => [f.id, f]));

  // The thread follows its end while the person is there; scrolled up, it stays put.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  });

  const shownSteps = new Set<number>();
  return (
    <section className="conversation">
      <header className="conv-head">
        <h1 className="conv-title">{state.matter.title || "Novo assunto"}</h1>
        {running && (
          <span className="k-status k-tone-positive">
            <span className="k-dot k-dot-pulse" />
            Trabalhando
          </span>
        )}
      </header>
      <div
        className="thread-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="thread">
          {messages.length === 0 && !running && <p className="thread-empty">Faça uma pergunta sobre o acervo. Cada achado vem com a citação que o sustenta.</p>}
          {messages.map((m, i) => {
            const prev = messages[i - 1];
            const same = prev?.role === m.role;
            if (m.role === "notice")
              return (
                <p key={m.id} className="notice">
                  <Markdown text={m.text} inline />
                </p>
              );
            if (m.role === "person")
              return (
                <div key={m.id} className={`msg msg-person${same ? " same" : ""}`}>
                  {m.author && !same && <span className="msg-who">{m.author}</span>}
                  <div className="bubble you">
                    <Markdown text={m.text} inline />
                  </div>
                </div>
              );
            const steps = m.turn !== null && !shownSteps.has(m.turn) ? (stepsByTurn.get(m.turn) ?? []) : [];
            if (m.turn !== null) shownSteps.add(m.turn);
            return (
              <div key={m.id} className="msg msg-agent">
                {steps.length > 0 && <Steps steps={steps} />}
                <Markdown text={m.text} className="agent-text" />
                {m.mentions.length > 0 && (
                  <div className="result-cards">
                    {m.mentions.map((ref) => {
                      const f = files.get(ref.file);
                      return f ? <ResultCard key={`${ref.file}-${ref.version}`} file={f} version={ref.version} onOpen={() => onOpenFile(f.id, ref.version)} /> : null;
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {liveTurns.map((t) => (
            <div key={`live-${t}`} className="msg msg-agent">
              {(stepsByTurn.get(t)?.length ?? 0) > 0 && <Steps steps={stepsByTurn.get(t)!} live={running} />}
              {deltas[t] && <Markdown text={deltas[t]!} className="agent-text streaming" />}
            </div>
          ))}
          {running && <p className="activity">{activityOf(state.steps, state.tasks)}</p>}
          {failure && <p className="k-note k-tone-danger turn-failure">{failure}</p>}
          {state.tasks.length > 0 && <Tasks tasks={state.tasks} steps={state.steps} />}
        </div>
      </div>
      <Composer onSend={onSend} busy={running} />
    </section>
  );
}

function activityOf(steps: Step[], tasks: Task[]): string {
  const runningTasks = tasks.filter((t) => t.status === "running").length;
  if (runningTasks > 0) return `${plural(runningTasks, "tarefa trabalhando", "tarefas trabalhando")}…`;
  const last = [...steps].filter((s) => s.task === null).sort((a, b) => b.id - a.id)[0];
  return last?.title ? `${last.title}…` : "Pesquisando no acervo…";
}

function Steps({ steps, live = false }: { steps: Step[]; live?: boolean }) {
  const [open, setOpen] = useState(false);
  const errors = steps.filter((s) => s.error).length;
  return (
    <div className="steps">
      <button className="steps-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="search" size={16} />
        <span>
          {plural(steps.length, "consulta ao acervo", "consultas ao acervo")}
          {live && " até agora"}
        </span>
        {errors > 0 && <span className="meta">{errors} com erro</span>}
        <Icon name={open ? "chevron" : "chevron-right"} size={14} />
      </button>
      {open && (
        <ol className="step-list">
          {steps.map((s) => (
            <li key={s.id} className={s.error ? "step-error" : ""}>
              <div className="step-title">{s.title || "Código"}</div>
              <pre className="code">{s.code}</pre>
              {s.output && <pre className="output">{s.output}</pre>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function ResultCard({ file, version, onOpen }: { file: WorkFile; version: number; onOpen(): void }) {
  const newer = file.rev > version;
  return (
    <button className="result-card" onClick={onOpen}>
      <span className="result-icon">
        <Icon name="table" size={18} />
      </span>
      <span className="result-text">
        <span className="result-title">{workTitle(file.path)}</span>
        <span className="meta">
          v{version} · {newer ? <span className="newer">há uma versão mais nova (v{file.rev})</span> : `atualizado ${ago(file.updatedAt)}`}
          {file.stale && !newer && <span className="newer"> · desatualizado</span>}
        </span>
      </span>
      <Icon name="chevron-right" size={16} />
    </button>
  );
}

const taskStatus: Record<Task["status"], { text: string; tone: string }> = {
  queued: { text: "Na fila", tone: "neutral" },
  running: { text: "Trabalhando", tone: "positive" },
  done: { text: "Concluída", tone: "neutral" },
  partial: { text: "Parcial", tone: "warning" },
  failed: { text: "Falhou", tone: "danger" },
  cancelled: { text: "Cancelada", tone: "neutral" },
};

function Tasks({ tasks, steps }: { tasks: Task[]; steps: Step[] }) {
  const active = tasks.filter((t) => t.status === "queued" || t.status === "running").length;
  return (
    <div className="tasks-card k-card">
      <div className="tasks-head">
        <span className="tasks-title">Tarefas</span>
        <span className="meta">{active > 0 ? `${active} de ${tasks.length} em andamento` : `${plural(tasks.length, "concluída", "concluídas")}`}</span>
      </div>
      <ul className="tasks">
        {tasks.map((t) => {
          const st = taskStatus[t.status];
          const count = steps.filter((s) => s.task === t.id).length;
          return (
            <li key={t.id} className="task">
              <span className={`k-dot k-tone-${st.tone}${t.status === "running" ? " k-dot-pulse" : ""}`} />
              <span className="task-text">
                <span className="task-title">
                  {t.id} {t.title}
                </span>
                {t.status === "running" && t.step ? <span className="meta task-step">{t.step}</span> : <span className="meta">{st.text}{count > 0 && ` · ${plural(count, "consulta", "consultas")}`}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Composer({ onSend, busy, autoFocus = false, placeholder, initial }: { onSend(text: string): Promise<void>; busy?: boolean; autoFocus?: boolean; placeholder?: string; initial?: string | null }) {
  const [text, setText] = useState(initial ?? "");
  const [sending, setSending] = useState(false);
  const submit = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    try {
      await onSend(t);
      setText("");
    } catch {
      // The error is told by whoever sent; the text stays to try again.
    }
    setSending(false);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <div className="dock">
      <div className="composer k-box">
        <textarea
          value={text}
          autoFocus={autoFocus}
          rows={1}
          placeholder={placeholder ?? (busy ? "Escreva para orientar o agente enquanto ele trabalha" : "Pergunte sobre o acervo")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          aria-label="Mensagem"
        />
        <button className="k-pill k-pill-ink k-pill-round" onClick={submit} disabled={!text.trim() || sending} aria-label="Enviar">
          <Icon name="arrow-up" />
        </button>
      </div>
    </div>
  );
}

const examples = [
  "Quais contratos ativos renovam automaticamente, qual o aviso prévio vigente de cada um e o que precisa de revisão?",
  "Monte uma tabela com partes, vigência e multa rescisória de cada contrato.",
  "Há aditivos sem assinatura ou sem data?",
];

export function NewMatter({ matters, onCreated }: { matters: MatterItem[] | null; onCreated(): void }) {
  const app = useApp();
  const [draft, setDraft] = useState<string | null>(null);
  const start = async (text: string) => {
    try {
      const title = text.split(/(?<=[.?!])\s/)[0]!.slice(0, 80);
      const matter = await api<MatterItem>("/matters", { body: { title } });
      await api(`/matters/${matter.id}/messages`, { body: { text } });
      onCreated();
      go({ screen: "matter", id: matter.id });
    } catch (err) {
      app.notify(message(err), "danger");
      throw err;
    }
  };
  const recent = [...(matters ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  return (
    <div className="new-matter">
      <div className="new-matter-inner">
        <h1>O que você quer saber do acervo?</h1>
        <p className="k-hint">O agente pesquisa os documentos que você pode ler e liga cada achado a um trecho verificado do original.</p>
        <Composer key={draft ?? ""} onSend={start} autoFocus placeholder="Pergunte sobre contratos, aditivos, e-mails, planilhas…" initial={draft} />
        <div className="examples">
          {examples.map((e) => (
            <button key={e} className="example" onClick={() => setDraft(e)}>
              {e}
            </button>
          ))}
        </div>
        {recent.length > 0 && (
          <div className="recent">
            <h2>Recentes</h2>
            {recent.map((m) => (
              <a key={m.id} className="recent-row" href={href({ screen: "matter", id: m.id })}>
                <span>{m.title || "Sem título"}</span>
                <span className="meta">{m.running ? "Trabalhando…" : ago(m.updatedAt)}</span>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
