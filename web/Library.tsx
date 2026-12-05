// Acervo, the input mode (docs/design.md, section 10): the folder tree, the current folder's files,
// upload by drop or button, notes, versions, rename, move, archive, input status, and access.
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Access } from "./Access.tsx";
import { api, message, type LibraryNode } from "./api.ts";
import { useApp } from "./context.tsx";
import { ago, bytes, ingestLabel, isRunning, plural } from "./format.ts";
import { Icon, type IconName } from "./icons.tsx";
import { NoteEditor } from "./NoteEditor.tsx";
import { go, href } from "./router.ts";
import { AskName, Dialog, More, StatusPill } from "./ui.tsx";

type Modal =
  | { kind: "folder" }
  | { kind: "note"; node: LibraryNode | null }
  | { kind: "rename"; node: LibraryNode }
  | { kind: "move"; node: LibraryNode }
  | { kind: "archive"; node: LibraryNode }
  | { kind: "access"; node: LibraryNode };

const canEdit = (n: LibraryNode | null) => !n || n.level !== "read";

export function iconOf(node: LibraryNode): IconName {
  if (node.kind === "folder") return "folder";
  const ext = node.name.slice(node.name.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "md") return "note";
  if (ext === "eml") return "mail";
  if (ext === "xlsx" || ext === "xls" || ext === "csv") return "sheet";
  return "doc";
}

export function Library({ folder }: { folder: number | null }) {
  const app = useApp();
  const nodes = app.nodes;
  const [modal, setModal] = useState<Modal | null>(null);
  const [uploading, setUploading] = useState<number>(0);
  const [dragging, setDragging] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const version = useRef<HTMLInputElement>(null);
  const versionOf = useRef<LibraryNode | null>(null);

  const byParent = useMemo(() => {
    const map = new Map<number | null, LibraryNode[]>();
    for (const n of nodes ?? []) {
      const list = map.get(n.parent) ?? [];
      list.push(n);
      map.set(n.parent, list);
    }
    for (const list of map.values()) list.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, "pt-BR") : a.kind === "folder" ? -1 : 1));
    return map;
  }, [nodes]);
  const byId = useMemo(() => new Map((nodes ?? []).map((n) => [n.id, n])), [nodes]);
  const current = folder === null ? null : (byId.get(folder) ?? null);
  const running = (nodes ?? []).some((n) => isRunning(n.ingest));

  // While anything is being read, the library is asked again every few seconds.
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => app.reloadLibrary().catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [running, app]);

  const act = async (what: Promise<unknown>, done?: string) => {
    try {
      await what;
      await app.reloadLibrary();
      if (done) app.notify(done);
    } catch (err) {
      app.notify(message(err), "danger");
    }
  };

  const send = async (files: File[]) => {
    if (files.length === 0) return;
    const form = new FormData();
    form.set("parent", folder === null ? "" : String(folder));
    for (const f of files) form.append("file", f);
    setUploading(files.length);
    await act(api("/library/upload", { body: form }), files.length === 1 ? `${files[0]!.name} enviado.` : `${files.length} arquivos enviados.`);
    setUploading(0);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (canEdit(current)) send([...e.dataTransfer.files]);
  };

  const trail: LibraryNode[] = [];
  for (let n = current; n; n = n.parent === null ? null : (byId.get(n.parent) ?? null)) trail.unshift(n);
  const children = byParent.get(folder) ?? [];

  if (folder !== null && nodes && !current) {
    return (
      <div className="screen">
        <p className="empty-screen">
          Esta pasta não existe ou está fora do seu acesso. <a href={href({ screen: "library", folder: null })}>Voltar ao acervo</a>
        </p>
      </div>
    );
  }

  return (
    <div className="screen library">
      <header className="screen-head">
        <nav className="crumbs" aria-label="Caminho">
          <a href={href({ screen: "library", folder: null })} className={current ? "" : "here"}>
            Acervo
          </a>
          {trail.map((n) => (
            <span key={n.id} className="crumb">
              <Icon name="chevron-right" size={14} />
              <a href={href({ screen: "library", folder: n.id })} className={n === current ? "here" : ""}>
                {n.name}
              </a>
            </span>
          ))}
        </nav>
        <div className="head-actions">
          {current?.level === "manage" && (
            <button className="k-pill k-pill-plain k-pill-small" onClick={() => setModal({ kind: "access", node: current })}>
              <Icon name="lock" size={16} />
              Acesso
            </button>
          )}
          {canEdit(current) && (
            <>
              <button className="k-pill k-pill-fill k-pill-small" onClick={() => setModal({ kind: "folder" })}>
                <Icon name="folder" size={16} />
                Nova pasta
              </button>
              <button className="k-pill k-pill-fill k-pill-small" onClick={() => setModal({ kind: "note", node: null })}>
                <Icon name="note" size={16} />
                Nova nota
              </button>
              <button className="k-pill k-pill-ink k-pill-small" onClick={() => upload.current?.click()} disabled={uploading > 0}>
                <Icon name="upload" size={16} />
                {uploading ? `Enviando ${uploading}…` : "Enviar arquivos"}
              </button>
            </>
          )}
        </div>
        <input
          ref={upload}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            send([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <input
          ref={version}
          type="file"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            const node = versionOf.current;
            e.target.value = "";
            if (!file || !node) return;
            const form = new FormData();
            form.set("file", file);
            act(api(`/library/nodes/${node.id}/version`, { body: form }), `Nova versão de ${node.name} enviada.`);
          }}
        />
      </header>
      <div className="library-body">
        <aside className="tree" aria-label="Pastas">
          <a className={`tree-row${folder === null ? " current" : ""}`} href={href({ screen: "library", folder: null })}>
            <Icon name="library" size={16} />
            <span>Acervo</span>
          </a>
          <FolderTree parent={null} byParent={byParent} current={folder} open={new Set(trail.map((n) => n.id))} depth={1} />
        </aside>
        <section
          className={`files${dragging ? " dragging" : ""}`}
          onDragOver={(e) => {
            if (!canEdit(current) || !e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragging(false)}
          onDrop={onDrop}
        >
          {nodes === null ? (
            <p className="k-loading files-empty">Carregando…</p>
          ) : children.length === 0 ? (
            <div className="files-empty">
              <Icon name="upload" size={28} />
              <p>{canEdit(current) ? "Arraste arquivos para cá ou use “Enviar arquivos”." : "Esta pasta está vazia."}</p>
              {canEdit(current) && <p className="meta">PDF, imagens, DOCX, XLSX, CSV, e-mails (.eml) e notas em Markdown.</p>}
            </div>
          ) : (
            <table className="file-table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Situação</th>
                  <th className="num">Versão</th>
                  <th>Atualizado</th>
                  <th aria-label="Ações" />
                </tr>
              </thead>
              <tbody>
                {children.map((n) => (
                  <Rows
                    key={n.id}
                    node={n}
                    depth={0}
                    byParent={byParent}
                    onOpen={(node) => (node.kind === "folder" ? go({ screen: "library", folder: node.id }) : app.openViewer({ kind: "node", id: node.id }))}
                    onRetry={(node) => act(api(`/library/nodes/${node.id}/retry`, { method: "POST" }), `Lendo ${node.name} de novo.`)}
                    menu={(node) => [
                      node.kind === "document" && { label: "Abrir", icon: "doc", onSelect: () => app.openViewer({ kind: "node", id: node.id }) },
                      node.kind === "document" && node.name.toLowerCase().endsWith(".md") && canEdit(node) && { label: "Editar nota", icon: "pencil", onSelect: () => setModal({ kind: "note", node }) },
                      node.kind === "document" &&
                        canEdit(node) && {
                          label: "Nova versão",
                          icon: "upload",
                          onSelect: () => {
                            versionOf.current = node;
                            version.current?.click();
                          },
                        },
                      canEdit(node) && { label: "Renomear", icon: "pencil", onSelect: () => setModal({ kind: "rename", node }) },
                      canEdit(node) && { label: "Mover", icon: "folder", onSelect: () => setModal({ kind: "move", node }) },
                      node.level === "manage" && { label: "Acesso", icon: "lock", onSelect: () => setModal({ kind: "access", node }) },
                      canEdit(node) && { label: "Arquivar", danger: true, onSelect: () => setModal({ kind: "archive", node }) },
                    ]}
                  />
                ))}
              </tbody>
            </table>
          )}
          {dragging && <div className="drop-veil">Solte para enviar a {current ? current.name : "Acervo"}</div>}
        </section>
      </div>

      {modal?.kind === "folder" && (
        <AskName
          title="Nova pasta"
          label="Nome da pasta"
          action="Criar pasta"
          onClose={() => setModal(null)}
          onSubmit={(name) => act(api("/library/folders", { body: { parent: folder, name } }))}
        />
      )}
      {modal?.kind === "rename" && (
        <AskName
          title={`Renomear ${modal.node.kind === "folder" ? "pasta" : "documento"}`}
          label="Novo nome"
          initial={modal.node.name}
          action="Renomear"
          onClose={() => setModal(null)}
          onSubmit={async (name) => {
            await api(`/library/nodes/${modal.node.id}`, { method: "PATCH", body: { name } });
            await app.reloadLibrary();
          }}
        />
      )}
      {modal?.kind === "note" && <NoteEditor parent={folder} node={modal.node} onClose={() => setModal(null)} onSaved={() => app.reloadLibrary()} />}
      {modal?.kind === "move" && <MoveDialog node={modal.node} byParent={byParent} onClose={() => setModal(null)} onMove={(parent) => act(api(`/library/nodes/${modal.node.id}`, { method: "PATCH", body: { parent } }), `${modal.node.name} movido.`)} />}
      {modal?.kind === "archive" && (
        <Dialog title={`Arquivar ${modal.node.name}?`} onClose={() => setModal(null)}>
          <p className="k-hint">{modal.node.kind === "folder" ? "A pasta e tudo o que ela contém deixam de aparecer no acervo e nas pesquisas." : "O documento deixa de aparecer no acervo e nas pesquisas."}</p>
          <div className="form-actions">
            <button className="k-pill k-pill-plain" onClick={() => setModal(null)}>
              Cancelar
            </button>
            <button
              className="k-pill k-pill-ink"
              onClick={() => {
                setModal(null);
                act(api(`/library/nodes/${modal.node.id}/archive`, { method: "POST" }), `${modal.node.name} arquivado.`);
              }}
            >
              Arquivar
            </button>
          </div>
        </Dialog>
      )}
      {modal?.kind === "access" && <Access node={modal.node} onClose={() => setModal(null)} />}
    </div>
  );
}

function FolderTree({ parent, byParent, current, open, depth }: { parent: number | null; byParent: Map<number | null, LibraryNode[]>; current: number | null; open: Set<number>; depth: number }) {
  const folders = (byParent.get(parent) ?? []).filter((n) => n.kind === "folder");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  return (
    <>
      {folders.map((f) => {
        const sub = (byParent.get(f.id) ?? []).some((n) => n.kind === "folder");
        const isOpen = open.has(f.id) || expanded.has(f.id);
        return (
          <div key={f.id}>
            <div className={`tree-row${f.id === current ? " current" : ""}`} style={{ paddingLeft: `calc(${depth} * var(--s-4))` }}>
              <button
                className="tree-toggle"
                aria-label={isOpen ? "Recolher" : "Expandir"}
                style={{ visibility: sub ? "visible" : "hidden" }}
                onClick={() =>
                  setExpanded((s) => {
                    const next = new Set(s);
                    if (next.has(f.id)) next.delete(f.id);
                    else next.add(f.id);
                    return next;
                  })
                }
              >
                <Icon name={isOpen ? "chevron" : "chevron-right"} size={14} />
              </button>
              <a href={href({ screen: "library", folder: f.id })}>
                <Icon name="folder" size={16} />
                <span>{f.name}</span>
              </a>
            </div>
            {isOpen && sub && <FolderTree parent={f.id} byParent={byParent} current={current} open={open} depth={depth + 1} />}
          </div>
        );
      })}
    </>
  );
}

function Rows({
  node,
  depth,
  byParent,
  onOpen,
  onRetry,
  menu,
}: {
  node: LibraryNode;
  depth: number;
  byParent: Map<number | null, LibraryNode[]>;
  onOpen(n: LibraryNode): void;
  onRetry(n: LibraryNode): void;
  menu(n: LibraryNode): Parameters<typeof More>[0]["items"];
}): ReactNode {
  // A document's children are its attachments (an email's), listed under it.
  const attachments = node.kind === "document" ? (byParent.get(node.id) ?? []) : [];
  const folderCount = node.kind === "folder" ? (byParent.get(node.id) ?? []).length : 0;
  return (
    <>
      <tr className={`k-tap${depth ? " attachment" : ""}`} onClick={() => onOpen(node)}>
        <td>
          <span className="file-name" style={{ paddingLeft: depth ? "var(--s-6)" : 0 }}>
            <span className="file-icon">
              <Icon name={depth ? "clip" : iconOf(node)} size={16} />
            </span>
            <span className="file-text">
              <span className="file-title">{node.name}</span>
              {node.ingest?.state === "failed" && node.ingest.error && <span className="file-error">{node.ingest.error}</span>}
            </span>
            {node.kind === "folder" && <span className="meta">{folderCount === 0 ? "vazia" : plural(folderCount, "item", "itens")}</span>}
          </span>
        </td>
        <td>{node.ingest && <Ingest node={node} onRetry={onRetry} />}</td>
        <td className="num meta">{node.version ? `v${node.version.n}` : ""}</td>
        <td className="meta">
          {node.version ? (
            <span title={node.version.createdBy ?? undefined}>
              {ago(node.version.createdAt)} · {bytes(node.version.size)}
            </span>
          ) : (
            ago(node.createdAt)
          )}
        </td>
        <td className="row-actions" onClick={(e) => e.stopPropagation()}>
          <More items={menu(node)} />
        </td>
      </tr>
      {attachments.map((a) => (
        <Rows key={a.id} node={a} depth={depth + 1} byParent={byParent} onOpen={onOpen} onRetry={onRetry} menu={menu} />
      ))}
    </>
  );
}

function Ingest({ node, onRetry }: { node: LibraryNode; onRetry(n: LibraryNode): void }) {
  const s = node.ingest!;
  const label = ingestLabel(s);
  return (
    <span className="ingest">
      <StatusPill text={label.text} tone={label.tone} pulse={label.running && s.state === "running"} />
      {s.state === "failed" && (
        <button
          className="k-pill k-pill-plain k-pill-small"
          onClick={(e) => {
            e.stopPropagation();
            onRetry(node);
          }}
        >
          <Icon name="refresh" size={14} />
          Tentar de novo
        </button>
      )}
    </span>
  );
}

function MoveDialog({ node, byParent, onClose, onMove }: { node: LibraryNode; byParent: Map<number | null, LibraryNode[]>; onClose(): void; onMove(parent: number | null): void }) {
  const [target, setTarget] = useState<number | null>(node.parent);
  const rows: { node: LibraryNode; depth: number }[] = [];
  const walk = (parent: number | null, depth: number) => {
    for (const f of byParent.get(parent) ?? []) {
      // A folder cannot go inside itself.
      if (f.kind !== "folder" || f.id === node.id) continue;
      rows.push({ node: f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 1);
  return (
    <Dialog title={`Mover ${node.name}`} onClose={onClose}>
      <div className="pick-list" role="listbox" aria-label="Pasta de destino">
        <button role="option" aria-selected={target === null} className="pick-row" onClick={() => setTarget(null)}>
          <Icon name="library" size={16} />
          Acervo
        </button>
        {rows.map(({ node: f, depth }) => (
          <button key={f.id} role="option" aria-selected={target === f.id} className="pick-row" style={{ paddingLeft: `calc(${depth} * var(--s-4) + var(--s-3))` }} onClick={() => setTarget(f.id)} disabled={f.level === "read"}>
            <Icon name="folder" size={16} />
            {f.name}
          </button>
        ))}
      </div>
      <div className="form-actions">
        <button className="k-pill k-pill-plain" onClick={onClose}>
          Cancelar
        </button>
        <button
          className="k-pill k-pill-ink"
          disabled={target === node.parent}
          onClick={() => {
            onClose();
            onMove(target);
          }}
        >
          Mover para cá
        </button>
      </div>
    </Dialog>
  );
}
