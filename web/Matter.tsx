// A matter (docs/design.md, section 10): the conversation in a reading column, followed live from the
// matter's events, with what the agent did told in words (one line while it works, its steps on
// demand, never its code), and a pane beside it for a result, the workspace, or a cited original.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api, ApiError, message, type MatterEvent, type MatterItem, type MatterState, type Message, type Step, type Task, type WorkFile } from "./api.ts";
import { MatterContext, PaneContext, useApp, usePane, type MatterLinks, type Pane, type PaneTarget } from "./context.tsx";
import { ago, fileTitle, plural } from "./format.ts";
import { Icon, iconOf, type IconName } from "./icons.tsx";
import { Markdown } from "./Markdown.tsx";
import { go, href } from "./router.ts";
import { snapshot, updateMatter, upsertMatter, useStore, type MatterLive } from "./store.ts";
import { Split } from "./ui.tsx";
import { OriginalPane } from "./Viewer.tsx";
import { FilesPane, ResultPane } from "./Work.tsx";

type Action = { kind: "load"; state: MatterState } | { kind: "event"; event: MatterEvent; seq: number | null } | { kind: "sent"; message: Message };

function upsert<T>(list: T[], item: T, same: (a: T) => boolean): T[] {
  const i = list.findIndex(same);
  if (i < 0) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

function reduce(live: MatterLive | null, action: Action): MatterLive | null {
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

/**
 * What the pane shows, as a stack: a result or the workspace starts it; an original opened from
 * there goes on top of it (with a way back), and opened from the conversation replaces what was on top.
 */
function usePaneStack() {
  const [stack, setStack] = useState<PaneTarget[]>([]);
  const open = (t: PaneTarget) =>
    setStack((s) => {
      if (t.kind === "result" || t.kind === "files") return [t];
      const top = s.at(-1);
      if (top && (top.kind === "result" || top.kind === "files")) return [...s, t];
      return [...s.slice(0, -1), t];
    });
  return { stack, open, back: () => setStack((s) => s.slice(0, -1)), close: () => setStack([]) };
}

export function MatterScreen({ id }: { id: number }) {
  const app = useApp();
  // Kept in the store: a matter opened before shows at once while it is refreshed.
  const live = useStore((d) => d.opened[id]) ?? null;
  const dispatch = (action: Action) => updateMatter(id, (m) => reduce(m, action));
  const [error, setError] = useState<string | null>(null);
  const pane = usePaneStack();
  const paneEmpty = useRef(true);
  paneEmpty.current = pane.stack.length === 0;

  useEffect(() => {
    let source: EventSource | null = null;
    let closed = false;
    api<MatterState>(`/matters/${id}`).then(
      (state) => {
        if (closed) return;
        dispatch({ kind: "load", state });
        const loadedAt = state.lastEvent;
        // Only what came after the loaded state; EventSource reconnects by itself and sends Last-Event-ID, so the stream resumes.
        source = new EventSource(`/api/matters/${id}/events?after=${loadedAt}`);
        const onEvent = (e: MessageEvent) => {
          let event: MatterEvent;
          try {
            event = JSON.parse(e.data);
          } catch {
            return;
          }
          const seq = e.lastEventId ? Number(e.lastEventId) : null;
          dispatch({ kind: "event", event, seq });
          // A result the agent just delivered (not one the stream replays) opens beside the conversation, unless something is open there.
          const first = event.kind === "message" && event.message.role === "agent" && seq !== null && seq > loadedAt ? event.message.mentions[0] : undefined;
          if (first && paneEmpty.current) pane.open({ kind: "result", file: first.file, version: first.version });
        };
        for (const k of KINDS) source.addEventListener(k, onEvent);
      },
      (err) => {
        if (closed) return;
        // Gone, or no longer shared: what was kept goes too. Otherwise what was kept stays on screen.
        if (err instanceof ApiError && err.status === 404) updateMatter(id, () => null);
        else if (snapshot().opened[id]) return app.notify(message(err), "danger");
        setError(message(err));
      },
    );
    return () => {
      closed = true;
      source?.close();
    };
  }, [id]);

  const send = async (text: string) => {
    try {
      const r = await api<{ message: Message }>(`/matters/${id}/messages`, { body: { text } });
      dispatch({ kind: "sent", message: r.message });
    } catch (err) {
      app.notify(message(err), "danger");
      throw err;
    }
  };

  const state = live?.state;
  const links: MatterLinks = useMemo(
    () => ({
      evidence: (eid: string) => state?.evidence.find((e) => e.id === eid),
      title: (path: string) => {
        const file = state?.files.find((f) => f.path === path);
        return file ? fileTitle(file) : null;
      },
      openWork: (path: string) => {
        const file = state?.files.find((f) => f.path === path || f.path === path.replace(/^\//, ""));
        if (file) pane.open({ kind: "result", file: file.id, version: null });
        else app.notify("Arquivo não encontrado.");
      },
    }),
    [state?.evidence, state?.files, app],
  );
  const top = pane.stack.at(-1) ?? null;
  const paneValue: Pane = { open: pane.open, current: top };

  if (error)
    return (
      <p className="empty page-inner">
        {error} <a href={href({ screen: "new-matter" })}>Novo assunto</a>
      </p>
    );
  if (!live || !state) return <p className="loading page-inner">Carregando…</p>;

  const back = pane.stack.length > 1 ? pane.back : undefined;
  let shown = null;
  if (top?.kind === "result") {
    const file = state.files.find((f) => f.id === top.file);
    if (file) shown = <ResultPane key={`${file.id}`} matterId={id} file={file} version={top.version} onClose={pane.close} onSend={send} />;
  } else if (top?.kind === "files") shown = <FilesPane files={state.files} onClose={pane.close} onOpen={(file) => pane.open({ kind: "result", file, version: null })} />;
  else if (top) shown = <OriginalPane key={`${top.kind}${top.id}`} target={top} onClose={pane.close} onBack={back} onOpen={pane.open} />;

  return (
    <MatterContext.Provider value={links}>
      <PaneContext.Provider value={paneValue}>
        <header className="topbar">
          <div className="topbar-title">
            <span>{state.matter.title || "Novo assunto"}</span>
          </div>
          {state.files.length > 0 && (
            <button className="btn btn-muted" aria-pressed={top?.kind === "files"} onClick={() => (top?.kind === "files" ? pane.close() : pane.open({ kind: "files" }))}>
              <Icon name="folder" size={16} />
              Arquivos
            </button>
          )}
        </header>
        <Split remember="matter" main={<Conversation live={live} onSend={send} current={top} />} pane={shown} />
      </PaneContext.Provider>
    </MatterContext.Provider>
  );
}

function Conversation({ live, onSend, current }: { live: MatterLive; onSend(text: string): Promise<void>; current: PaneTarget | null }) {
  const app = useApp();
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
  const activeTasks = state.tasks.filter((t) => t.status === "queued" || t.status === "running");

  // The thread follows its end while the person is there; scrolled up, it stays put.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  });

  const shownSteps = new Set<number>();
  return (
    <>
      <div
        className="thread-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="thread">
          {messages.map((m) => {
            if (m.role === "notice")
              return (
                <p key={m.id} className="notice">
                  <Markdown text={m.text} inline />
                </p>
              );
            if (m.role === "person")
              return (
                <div key={m.id} className="msg-person">
                  {m.author && m.author !== app.person.name && <span className="msg-who">{m.author}</span>}
                  <div className="bubble">
                    <Markdown text={m.text} inline />
                  </div>
                </div>
              );
            const steps = m.turn !== null && !shownSteps.has(m.turn) ? (stepsByTurn.get(m.turn) ?? []) : [];
            if (m.turn !== null) shownSteps.add(m.turn);
            return (
              <div key={m.id} className="msg-agent">
                {steps.length > 0 && <WorkLine steps={steps} />}
                <Markdown text={m.text} />
                {m.mentions.map((ref) => {
                  const f = files.get(ref.file);
                  return f ? <ResultCard key={`${ref.file}-${ref.version}`} file={f} version={ref.version} current={current?.kind === "result" && current.file === f.id} /> : null;
                })}
              </div>
            );
          })}
          {liveTurns.map((t) => (
            <div key={`live-${t}`} className="msg-agent">
              <WorkLine steps={stepsByTurn.get(t) ?? []} live={running} />
              {deltas[t] && <Markdown text={deltas[t]!} />}
            </div>
          ))}
          {running && liveTurns.length === 0 && (
            <div className="msg-agent">
              <WorkLine steps={[]} live />
            </div>
          )}
          {activeTasks.length > 0 && <Tasks tasks={activeTasks} />}
          {failure && <p className="failure">{failure}</p>}
        </div>
      </div>
      <Composer onSend={onSend} placeholder={running ? "Orientar o agente…" : "Responder…"} />
    </>
  );
}

/** The icon of what a step did, by the tools it used: writing, delegating, citing, searching, reading, looking around. */
function stepIcon(tools: string[]): IconName {
  if (tools.includes("write") || tools.includes("edit")) return "pencil";
  if (tools.some((t) => t.startsWith("task."))) return "people";
  if (tools.includes("cite")) return "quote";
  if (tools.includes("grep")) return "search";
  if (tools.includes("read")) return "doc";
  if (tools.includes("tree")) return "folder";
  return "check";
}

/**
 * What the agent did in a turn, in words. While it works, the step it is on; after, how many steps
 * and documents. Opened, each step's title and the documents it read, which open beside.
 */
function WorkLine({ steps, live = false }: { steps: Step[]; live?: boolean }) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const names = new Map((app.nodes ?? []).map((n) => [n.id, n]));
  const docs = new Set(steps.flatMap((s) => s.docs).filter((d) => names.has(d)));
  const now = steps.at(-1)?.title;
  const summary = live ? `${now ?? "Pensando"}…` : [plural(steps.length, "passo", "passos"), docs.size > 0 && plural(docs.size, "documento", "documentos")].filter(Boolean).join(" · ");
  return (
    <div>
      <button className="work-line" aria-expanded={open} onClick={() => steps.length > 0 && setOpen(!open)}>
        {live ? <span className="spinner" /> : <Icon name="list" size={16} />}
        <span className={`work-line-text${live ? " shimmer" : ""}`}>{summary}</span>
        {steps.length > 0 && (
          <span className="chev">
            <Icon name="chevron-right" size={14} />
          </span>
        )}
      </button>
      {open && (
        <ol className="steps">
          {steps.map((s) => (
            <StepRow key={s.id} step={s} names={names} />
          ))}
        </ol>
      )}
    </div>
  );
}

function StepRow({ step, names }: { step: Step; names: Map<number, { id: number; name: string; kind: "folder" | "document" }> }) {
  const pane = usePane();
  const docs = step.docs.flatMap((d) => names.get(d) ?? []);
  return (
    <li className={`step${step.error ? " failed" : ""}`}>
      <span className="step-line">
        <Icon name={step.error ? "alert" : stepIcon(step.tools)} size={16} />
        {step.title}
      </span>
      {docs.length > 0 && (
        <span className="step-docs">
          {docs.map((d) => (
            <button key={d.id} className="doc-chip" title={d.name} onClick={() => pane?.open({ kind: "node", id: d.id })}>
              <Icon name={iconOf(d)} size={12} />
              <span>{d.name}</span>
            </button>
          ))}
        </span>
      )}
    </li>
  );
}

function ResultCard({ file, version, current }: { file: WorkFile; version: number; current: boolean }) {
  const pane = usePane();
  const newer = file.rev > version;
  return (
    <button className="result-card" aria-current={current} onClick={() => pane?.open({ kind: "result", file: file.id, version })}>
      <span className="result-card-icon">
        <Icon name="table" size={18} />
      </span>
      <span className="result-card-text">
        <span className="result-card-title">{fileTitle(file)}</span>
        <span className="meta">
          v{version} · {newer ? `mais nova: v${file.rev}` : ago(file.updatedAt)}
        </span>
      </span>
      {file.stale && !newer && <span className="tag tag-stale">Desatualizado</span>}
    </button>
  );
}

const taskStatus: Record<Task["status"], string> = {
  queued: "Na fila",
  running: "Trabalhando",
  done: "Concluída",
  partial: "Parcial",
  failed: "Falhou",
  cancelled: "Cancelada",
};

function Tasks({ tasks }: { tasks: Task[] }) {
  return (
    <div className="tasks">
      {tasks.map((t) => (
        <div key={t.id} className="task">
          {t.status === "running" ? <span className="spinner" /> : <span className="dot" />}
          <span className="task-title">
            {t.id} · {t.title}
          </span>
          <span className="task-step">{t.step ?? taskStatus[t.status]}</span>
        </div>
      ))}
    </div>
  );
}

function Composer({ onSend, placeholder, autoFocus = false, initial }: { onSend(text: string): Promise<void>; placeholder: string; autoFocus?: boolean; initial?: string | null }) {
  const [text, setText] = useState(initial ?? "");
  const [sending, setSending] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  // The box grows with what is written, up to its CSS max-height.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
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
      <div className="composer">
        <textarea ref={area} value={text} autoFocus={autoFocus} rows={1} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} aria-label="Mensagem" />
        <button className="send" onClick={submit} disabled={!text.trim() || sending} aria-label="Enviar">
          <Icon name="arrow-up" size={18} />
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

export function NewMatter() {
  const app = useApp();
  const [draft, setDraft] = useState<string | null>(null);
  const start = async (text: string) => {
    try {
      const title = text.split(/(?<=[.?!])\s/)[0]!.slice(0, 80);
      const created = await api<MatterItem>("/matters", { body: { title } });
      const { message: first } = await api<{ message: Message }>(`/matters/${created.id}/messages`, { body: { text } });
      // The new matter shows at once, its question asked; its state and stream follow.
      const matter = { ...created, running: true };
      upsertMatter(matter);
      updateMatter(matter.id, () => ({ state: { matter, messages: [first], steps: [], files: [], tasks: [], evidence: [], lastEvent: 0 }, running: true, deltas: {}, failure: null }));
      go({ screen: "matter", id: matter.id });
    } catch (err) {
      app.notify(message(err), "danger");
      throw err;
    }
  };
  return (
    <div className="start">
      <div className="start-inner">
        <h1>O que você quer saber?</h1>
        <Composer key={draft ?? ""} onSend={start} autoFocus placeholder="Pergunte sobre contratos, aditivos, e-mails, planilhas…" initial={draft} />
        <div className="suggestions">
          {examples.map((e) => (
            <button key={e} className="suggestion" onClick={() => setDraft(e)}>
              <Icon name="chat" size={16} />
              {e}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
