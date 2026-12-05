// A matter's work in the pane beside its conversation: a work file (a result, a draft, a task's
// report) with its versions, what changed from the one before, the stale warning and its update,
// and editing; and the workspace, the work/ tree with the tasks' folders.
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { api, message, type WorkFile, type WorkVersion } from "./api.ts";
import { useApp } from "./context.tsx";
import { DiffView } from "./Diff.tsx";
import { ago, fileTitle, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Markdown } from "./Markdown.tsx";
import { putVersions, useStore } from "./store.ts";
import { MenuButton, PaneHead } from "./ui.tsx";

type Mode = "read" | "diff" | "edit";

export function ResultPane({ matterId, file, version, onClose, onSend }: { matterId: number; file: WorkFile; version: number | null; onClose(): void; onSend(text: string): Promise<void> }) {
  const app = useApp();
  // Kept per file: a result seen before opens at once; a newer rev is asked for while the kept ones show.
  const versions = useStore((d) => d.versions[file.id]) ?? null;
  const behind = !versions || versions.at(-1)!.n < file.rev;
  const [n, setN] = useState<number | null>(version);
  const [mode, setMode] = useState<Mode>("read");
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [updating, setUpdating] = useState(false);

  // The newest is shown unless one was chosen.
  useEffect(() => {
    if (!behind) return;
    api<{ versions: WorkVersion[] }>(`/matters/${matterId}/files/${file.id}/versions`).then(
      (r) => putVersions(file.id, r.versions),
      (err) => app.notify(message(err), "danger"),
    );
  }, [matterId, file.id, file.rev]);
  useEffect(() => setN(version), [version]);

  const shownN = n ?? versions?.at(-1)?.n ?? null;
  const shown = versions?.find((v) => v.n === shownN) ?? null;
  const previous = versions && shown ? ([...versions].reverse().find((v) => v.n < shown.n) ?? null) : null;

  const save = async () => {
    if (draft === null) return;
    setSaving(true);
    try {
      const v = await api<WorkVersion>(`/matters/${matterId}/files/${file.id}`, { method: "PUT", body: { content: draft, rev: file.rev } });
      putVersions(file.id, [...(versions ?? []), v]);
      setN(v.n);
      setMode("read");
      setDraft(null);
    } catch (err) {
      app.notify(message(err), "danger");
    }
    setSaving(false);
  };

  return (
    <>
      <PaneHead icon={file.isResult ? "table" : "note"} title={fileTitle(file)} onClose={onClose}>
        {versions && versions.length > 1 && (
          <MenuButton
            label="Versões"
            icon="history"
            className="btn btn-muted"
            text={`v${shownN}`}
            items={[...versions].reverse().map((v) => ({ label: `v${v.n} · ${v.author} · ${ago(v.createdAt)}`, onSelect: () => (setN(v.n), mode === "edit" && setMode("read")) }))}
          />
        )}
        <button className="btn btn-icon" aria-pressed={mode === "diff"} disabled={!previous} onClick={() => setMode(mode === "diff" ? "read" : "diff")} aria-label="Diferenças" title={previous ? `O que mudou desde v${previous.n}` : "Sem versão anterior"}>
          <Icon name="diff" size={16} />
        </button>
        <button
          className="btn btn-icon"
          aria-pressed={mode === "edit"}
          aria-label="Editar"
          title="Editar"
          onClick={() => {
            if (mode === "edit") return setMode("read");
            setDraft(versions?.at(-1)?.content ?? "");
            setMode("edit");
          }}
        >
          <Icon name="pencil" size={16} />
        </button>
      </PaneHead>
      <div className="pane-body">
        {shown && mode !== "edit" && (
          <div className="result-bar">
            <span className="result-when" title={when(shown.createdAt)}>
              v{shown.n} · {shown.author} · {ago(shown.createdAt)}
              {mode === "diff" && previous && ` · comparado com v${previous.n}`}
            </span>
          </div>
        )}
        {file.stale && mode !== "edit" && (
          <div className="callout">
            <Icon name="alert" size={16} />
            <span className="callout-text">Desatualizado: {file.stale.reason}</span>
            <button
              className="btn btn-white btn-sm"
              disabled={updating}
              onClick={async () => {
                setUpdating(true);
                await onSend(`Atualize [[work/${file.path}]]: ${file.stale!.reason}`).catch(() => {});
                setUpdating(false);
              }}
            >
              <Icon name="refresh" size={14} />
              Atualizar
            </button>
          </div>
        )}
        {!versions && <p className="loading pane-pad">Carregando…</p>}
        {shown && mode === "read" && (
          <div className="result-doc">
            <Markdown text={shown.content} />
          </div>
        )}
        {shown && mode === "diff" && previous && (
          <div className="result-doc">
            <DiffView before={previous.content} after={shown.content} />
          </div>
        )}
        {mode === "edit" && draft !== null && (
          <div className="edit">
            <textarea className="area" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} autoFocus />
            <div className="actions">
              <span className="meta">Vira a v{file.rev + 1}</span>
              <button className="btn" onClick={() => setMode("read")}>
                Cancelar
              </button>
              <button className="btn btn-primary" onClick={save} disabled={saving || draft === versions?.at(-1)?.content}>
                {saving ? "Salvando…" : "Salvar"}
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

type Tree = { name: string; path: string; dirs: Map<string, Tree>; files: WorkFile[] };

export function FilesPane({ files, onClose, onOpen }: { files: WorkFile[]; onClose(): void; onOpen(id: number): void }) {
  const root = useMemo(() => {
    const root: Tree = { name: "", path: "", dirs: new Map(), files: [] };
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
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const rows: { depth: number; dir?: Tree; file?: WorkFile }[] = [];
  const walk = (t: Tree, depth: number) => {
    for (const d of [...t.dirs.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))) {
      rows.push({ depth, dir: d });
      if (!closed.has(d.path)) walk(d, depth + 1);
    }
    for (const f of [...t.files].sort((a, b) => a.path.localeCompare(b.path, "pt-BR"))) rows.push({ depth, file: f });
  };
  walk(root, 0);
  return (
    <>
      <PaneHead icon="folder" title="Arquivos" onClose={onClose} />
      <div className="pane-body">
        <div className="tree files" role="tree">
          {rows.map(({ depth, dir, file }) =>
            dir ? (
              <div
                key={dir.path}
                className="row"
                role="treeitem"
                aria-expanded={!closed.has(dir.path)}
                style={{ "--depth": depth } as CSSProperties}
                onClick={() =>
                  setClosed((s) => {
                    const next = new Set(s);
                    if (next.has(dir.path)) next.delete(dir.path);
                    else next.add(dir.path);
                    return next;
                  })
                }
              >
                <span className="row-toggle" aria-expanded={!closed.has(dir.path)}>
                  <Icon name="chevron-right" size={14} />
                </span>
                <span className="row-icon">
                  <Icon name="folder" size={16} />
                </span>
                <span className="row-name">{dir.name}</span>
              </div>
            ) : (
              <div key={file!.id} className="row" role="treeitem" style={{ "--depth": depth } as CSSProperties} onClick={() => onOpen(file!.id)}>
                <span className="row-toggle leaf" />
                <span className="row-icon">
                  <Icon name={file!.isResult ? "table" : "note"} size={16} />
                </span>
                <span className="row-name">{file!.path.slice(file!.path.lastIndexOf("/") + 1)}</span>
                {file!.rev > 1 && <span className="row-version">v{file!.rev}</span>}
                <span className="row-fill" />
                {file!.stale && <span className="tag tag-stale">Desatualizado</span>}
                <span className="row-when">{ago(file!.updatedAt)}</span>
              </div>
            ),
          )}
        </div>
      </div>
    </>
  );
}
