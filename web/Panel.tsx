// The matter's work, beside the conversation: its results (versions, diffs, stale badge, edit), its
// sources (the evidence) and its workspace (the work/ tree, task folders included).
import { useEffect, useMemo, useState } from "react";
import { api, message, type MatterState, type WorkFile, type WorkVersion } from "./api.ts";
import { useApp } from "./context.tsx";
import { DiffView } from "./Diff.tsx";
import { ago, plural, when, workTitle } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Markdown, pagesLabel, whereOf } from "./Markdown.tsx";

export type PanelState = { tab: "results" | "sources" | "work"; file: number | null; version: number | null };

type Versions = Record<number, { rev: number; list: WorkVersion[] }>;

export function Panel({ matterId, state, panel, onPanel, onSend }: { matterId: number; state: MatterState; panel: PanelState; onPanel(p: PanelState): void; onSend(text: string): Promise<void> }) {
  const [versions, setVersions] = useState<Versions>({});
  const results = useMemo(() => state.files.filter((f) => f.isResult).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [state.files]);

  // Each result's versions, asked again when it gets a new one.
  const wanted = state.files.filter((f) => f.isResult || f.id === panel.file);
  const key = wanted.map((f) => `${f.id}:${f.rev}`).join(",");
  useEffect(() => {
    for (const f of wanted) {
      if (versions[f.id]?.rev === f.rev) continue;
      api<{ versions: WorkVersion[] }>(`/matters/${matterId}/files/${f.id}/versions`).then(
        (r) => setVersions((v) => ({ ...v, [f.id]: { rev: f.rev, list: [...r.versions].sort((a, b) => a.n - b.n) } })),
        () => {},
      );
    }
    // `key` stands for the files and their revs.
  }, [key, matterId]);

  const selected = panel.file === null ? null : (state.files.find((f) => f.id === panel.file) ?? null);
  const tabs = [
    { id: "results", label: "Resultados", count: results.length },
    { id: "sources", label: "Fontes", count: state.evidence.length },
    { id: "work", label: "Área de trabalho", count: null },
  ] as const;

  return (
    <aside className="panel" aria-label="Trabalho do assunto">
      <div className="panel-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" className="k-pill k-pill-small" aria-selected={panel.tab === t.id} onClick={() => onPanel({ tab: t.id, file: t.id === panel.tab ? null : panel.file, version: null })}>
            {t.label}
            {t.count !== null && t.count > 0 && <span className="tab-count">{t.count}</span>}
          </button>
        ))}
      </div>
      <div className="panel-body">
        {panel.tab === "results" &&
          (selected ? (
            <ResultDetail
              key={selected.id}
              matterId={matterId}
              file={selected}
              versions={versions[selected.id]?.list ?? null}
              initialVersion={panel.version}
              onBack={() => onPanel({ tab: "results", file: null, version: null })}
              onSend={onSend}
              onSaved={(v) => setVersions((all) => ({ ...all, [selected.id]: { rev: v.n, list: [...(all[selected.id]?.list ?? []), v] } }))}
            />
          ) : (
            <Results results={results} versions={versions} onOpen={(id) => onPanel({ tab: "results", file: id, version: null })} />
          ))}
        {panel.tab === "sources" && <Sources state={state} />}
        {panel.tab === "work" && <Workspace files={state.files} onOpen={(id) => onPanel({ tab: "results", file: id, version: null })} />}
      </div>
    </aside>
  );
}

function Results({ results, versions, onOpen }: { results: WorkFile[]; versions: Versions; onOpen(id: number): void }) {
  if (results.length === 0) return <p className="panel-empty">Os resultados que o agente produzir aparecem aqui, do mais recente ao mais antigo.</p>;
  return (
    <ol className="timeline">
      {results.map((f) => {
        const latest = versions[f.id]?.list.at(-1);
        return (
          <li key={f.id}>
            <button className="timeline-item" onClick={() => onOpen(f.id)}>
              <span className="timeline-head">
                <span className="timeline-title">{workTitle(f.path)}</span>
                <span className="meta">v{f.rev}</span>
              </span>
              {latest?.summary && <span className="timeline-summary">{latest.summary}</span>}
              <span className="meta">
                {f.author} · {ago(f.updatedAt)}
              </span>
              {f.stale && (
                <span className="stale-badge">
                  <span className="k-dot" />
                  Desatualizado: {f.stale.reason}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

type Mode = "read" | "diff" | "edit";

function ResultDetail({
  matterId,
  file,
  versions,
  initialVersion,
  onBack,
  onSend,
  onSaved,
}: {
  matterId: number;
  file: WorkFile;
  versions: WorkVersion[] | null;
  initialVersion: number | null;
  onBack(): void;
  onSend(text: string): Promise<void>;
  onSaved(v: WorkVersion): void;
}) {
  const app = useApp();
  const [n, setN] = useState<number | null>(initialVersion);
  const [mode, setMode] = useState<Mode>("read");
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [updating, setUpdating] = useState(false);

  const shownN = n ?? versions?.at(-1)?.n ?? null;
  const shown = versions?.find((v) => v.n === shownN) ?? null;
  const previous = versions && shown ? ([...versions].reverse().find((v) => v.n < shown.n) ?? null) : null;

  const save = async () => {
    if (draft === null) return;
    setSaving(true);
    try {
      const v = await api<WorkVersion>(`/matters/${matterId}/files/${file.id}`, { method: "PUT", body: { content: draft, rev: file.rev } });
      onSaved(v);
      setN(v.n);
      setMode("read");
      setDraft(null);
      app.notify(`Versão ${v.n} salva.`);
    } catch (err) {
      app.notify(message(err), "danger");
    }
    setSaving(false);
  };

  return (
    <div className="result">
      <div className="result-top">
        <button className="k-pill k-pill-plain k-pill-small" onClick={onBack}>
          <Icon name="back" size={14} />
          Resultados
        </button>
      </div>
      <div className="result-head">
        <h2>{workTitle(file.path)}</h2>
        <span className="meta">
          work/{file.path} · {file.author} · {ago(file.updatedAt)}
        </span>
      </div>
      {file.stale && (
        <div className="stale">
          <span className="k-dot" />
          <span className="stale-text">
            <strong>Desatualizado.</strong> {file.stale.reason}
          </span>
          <button
            className="k-pill k-pill-fill k-pill-small"
            disabled={updating}
            onClick={async () => {
              setUpdating(true);
              await onSend(`Atualize [[work/${file.path}]]: ${file.stale!.reason}`).catch(() => {});
              setUpdating(false);
            }}
          >
            <Icon name="refresh" size={14} />
            {updating ? "Pedindo…" : "Atualizar"}
          </button>
        </div>
      )}
      <div className="result-bar">
        <div className="versions" role="tablist" aria-label="Versões">
          {versions?.map((v) => (
            <button key={v.n} role="tab" className="k-pill k-pill-small" aria-selected={v.n === shownN && mode !== "edit"} onClick={() => (setN(v.n), mode === "edit" && setMode("read"))} title={`${v.author}, ${when(v.createdAt)}`}>
              v{v.n}
            </button>
          ))}
        </div>
        <div className="modes">
          <button className="k-pill k-pill-small k-pill-plain" aria-pressed={mode === "diff"} disabled={!previous} onClick={() => setMode(mode === "diff" ? "read" : "diff")} title={previous ? `Comparar v${shownN} com v${previous.n}` : "Não há versão anterior"}>
            <Icon name="diff" size={14} />
            Diferenças
          </button>
          <button
            className="k-pill k-pill-small k-pill-plain"
            aria-pressed={mode === "edit"}
            onClick={() => {
              if (mode === "edit") return setMode("read");
              setDraft(versions?.at(-1)?.content ?? "");
              setMode("edit");
            }}
          >
            <Icon name="pencil" size={14} />
            Editar
          </button>
        </div>
      </div>
      {shown && mode !== "edit" && (
        <p className="version-line meta">
          v{shown.n} por {shown.author}, {when(shown.createdAt)}
          {shown.summary && <> — {shown.summary}</>}
          {mode === "diff" && previous && <>. Comparando com v{previous.n}.</>}
        </p>
      )}
      {!versions && <p className="k-loading">Carregando versões…</p>}
      {shown && mode === "read" && <Markdown text={shown.content} className="result-doc" />}
      {shown && mode === "diff" && previous && <DiffView before={previous.content} after={shown.content} />}
      {mode === "edit" && draft !== null && (
        <div className="edit">
          <textarea className="k-box edit-text" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} autoFocus />
          <div className="form-actions">
            <span className="meta form-hint">Salvar cria a versão {file.rev + 1}. O agente verá a sua alteração no próximo turno.</span>
            <button className="k-pill k-pill-plain" onClick={() => setMode("read")}>
              Cancelar
            </button>
            <button className="k-pill k-pill-ink" onClick={save} disabled={saving || draft === versions?.at(-1)?.content}>
              {saving ? "Salvando…" : "Salvar versão"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Sources({ state }: { state: MatterState }) {
  const app = useApp();
  const list = [...state.evidence].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  if (list.length === 0) return <p className="panel-empty">Cada trecho que o agente citar aparece aqui, com o documento e a página.</p>;
  return (
    <ul className="sources">
      {list.map((e) => {
        const where = whereOf(e, app.nodes);
        return (
        <li key={e.id}>
          <button className="source" onClick={() => app.openViewer({ kind: "evidence", id: e.id })}>
            <span className="source-head">
              <span className="chip chip-evidence static">{e.id}</span>
              <span className="source-doc">{e.readable ? where.doc : "Fonte fora do seu acesso"}</span>
              {e.pages.length > 0 && <span className="meta">{pagesLabel(e.pages)}</span>}
            </span>
            {e.readable && (
              <span className="source-quote">
                <q className="marked">{e.quote}</q>
              </span>
            )}
            {e.readable && where.section && <span className="meta">{where.section}</span>}
            {e.readable && !e.exact && <span className="approx">trecho aproximado</span>}
          </button>
        </li>
        );
      })}
    </ul>
  );
}

type Tree = { name: string; path: string; dirs: Map<string, Tree>; files: WorkFile[] };

function Workspace({ files, onOpen }: { files: WorkFile[]; onOpen(id: number): void }) {
  const root = useMemo(() => {
    const root: Tree = { name: "work", path: "", dirs: new Map(), files: [] };
    for (const f of files) {
      const parts = f.path.split("/");
      let at = root;
      for (const dir of parts.slice(0, -1)) {
        let next = at.dirs.get(dir);
        if (!next) at.dirs.set(dir, (next = { name: dir, path: `${at.path}${dir}/`, dirs: new Map(), files: [] }));
        at = next;
      }
      at.files.push(f);
    }
    return root;
  }, [files]);
  if (files.length === 0) return <p className="panel-empty">A área de trabalho está vazia. O agente guarda aqui rascunhos, resultados e as pastas das tarefas.</p>;
  return (
    <div className="worktree">
      <div className="work-root meta">work/ · {plural(files.length, "arquivo", "arquivos")}</div>
      <WorkDir tree={root} depth={0} onOpen={onOpen} />
    </div>
  );
}

function WorkDir({ tree, depth, onOpen }: { tree: Tree; depth: number; onOpen(id: number): void }) {
  const dirs = [...tree.dirs.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const files = [...tree.files].sort((a, b) => a.path.localeCompare(b.path, "pt-BR"));
  return (
    <ul className="work-list">
      {dirs.map((d) => (
        <li key={d.path}>
          <div className="work-dir" style={{ paddingLeft: `calc(${depth} * var(--s-4) + var(--s-2))` }}>
            <Icon name="folder" size={16} />
            {d.name}
          </div>
          <WorkDir tree={d} depth={depth + 1} onOpen={onOpen} />
        </li>
      ))}
      {files.map((f) => (
        <li key={f.id}>
          <button className="work-file" style={{ paddingLeft: `calc(${depth} * var(--s-4) + var(--s-2))` }} onClick={() => onOpen(f.id)}>
            <Icon name={f.isResult ? "table" : "note"} size={16} />
            <span className="work-name">{f.path.slice(f.path.lastIndexOf("/") + 1)}</span>
            {f.stale && <span className="k-dot k-tone-warning" title="Desatualizado" />}
            <span className="meta">
              v{f.rev} · {ago(f.updatedAt)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
