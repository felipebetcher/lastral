// The knowledge base (docs/design.md, section 10): one tree of folders and documents over the whole
// screen, opened by chevrons, with what can be added first and each row's tools on hover. Files
// dropped on a folder go into it. A document opens in a pane beside the tree.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Access } from "./Access.tsx";
import { api, message, type LibraryNode } from "./api.ts";
import { PaneContext, useApp, type Pane } from "./context.tsx";
import { ago, bytes, ingestLabel } from "./format.ts";
import { Icon, iconOf } from "./icons.tsx";
import { NoteEditor } from "./NoteEditor.tsx";
import { go } from "./router.ts";
import { removeNode, upsertNodes } from "./store.ts";
import { AskName, Dialog, MenuButton, Split, type MenuItem } from "./ui.tsx";
import { OriginalPane } from "./Viewer.tsx";

type Modal =
  | { kind: "folder"; parent: number | null }
  | { kind: "note"; parent: number | null; node: LibraryNode | null }
  | { kind: "rename"; node: LibraryNode }
  | { kind: "move"; node: LibraryNode }
  | { kind: "archive"; node: LibraryNode }
  | { kind: "access"; node: LibraryNode };

const canEdit = (n: LibraryNode | null) => !n || n.level !== "read";

const one = (node: LibraryNode) => upsertNodes([node]);

const EXPANDED = "glis.expanded";

function useExpanded(): [Set<number>, (id: number, open?: boolean) => void] {
  const [set, setSet] = useState<Set<number>>(() => new Set(JSON.parse(localStorage.getItem(EXPANDED) ?? "[]") as number[]));
  const toggle = (id: number, open?: boolean) =>
    setSet((s) => {
      const on = open ?? !s.has(id);
      if (on === s.has(id)) return s;
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      localStorage.setItem(EXPANDED, JSON.stringify([...next]));
      return next;
    });
  return [set, toggle];
}

export function Library({ open }: { open: number | null }) {
  const app = useApp();
  const nodes = app.nodes;
  const [modal, setModal] = useState<Modal | null>(null);
  const [expanded, toggle] = useExpanded();
  const [drop, setDrop] = useState<number | null | undefined>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  const pickInto = useRef<number | null>(null);
  const versionPicker = useRef<HTMLInputElement>(null);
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

  // What opens from elsewhere (a link, a mention) shows where it lies.
  useEffect(() => {
    if (open === null) return;
    for (let n = byId.get(open); n && n.parent !== null; n = byId.get(n.parent)) toggle(n.parent, true);
  }, [open, byId]);

  // A write's answer shows at once; the rest of what it changed (paths below a move, input steps)
  // arrives through the store's live stream.
  const act = async <T,>(what: Promise<T>, apply: (answer: T) => void, done?: string) => {
    try {
      apply(await what);
      if (done) app.notify(done);
    } catch (err) {
      app.notify(message(err), "danger");
    }
  };

  const send = async (files: File[], parent: number | null) => {
    if (files.length === 0) return;
    const form = new FormData();
    form.set("parent", parent === null ? "" : String(parent));
    for (const f of files) form.append("file", f);
    if (parent !== null) toggle(parent, true);
    await act(api<{ nodes: LibraryNode[] }>("/library/upload", { body: form }), (r) => upsertNodes(r.nodes), files.length === 1 ? `${files[0]!.name} enviado` : `${files.length} arquivos enviados`);
  };
  const pick = (parent: number | null) => {
    pickInto.current = parent;
    picker.current?.click();
  };

  // A drop goes to the folder under the pointer, a document's folder, or the top of the tree.
  const dropTarget = (e: DragEvent): number | null => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-into]");
    const into = row?.dataset.into;
    return into ? Number(into) : null;
  };
  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    const target = dropTarget(e);
    if (!canEdit(target === null ? null : (byId.get(target) ?? null))) return;
    e.preventDefault();
    setDrop(target);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const target = dropTarget(e);
    setDrop(undefined);
    send([...e.dataTransfer.files], target);
  };

  const addItems = (parent: number | null): MenuItem[] => [
    { label: "Enviar arquivos", icon: "upload", onSelect: () => pick(parent) },
    { label: "Nova pasta", icon: "folder", onSelect: () => setModal({ kind: "folder", parent }) },
    { label: "Nova nota", icon: "note", onSelect: () => setModal({ kind: "note", parent, node: null }) },
  ];
  const moreItems = (node: LibraryNode): MenuItem[] => [
    node.kind === "document" && node.name.toLowerCase().endsWith(".md") && canEdit(node) && { label: "Editar nota", icon: "pencil", onSelect: () => setModal({ kind: "note", parent: node.parent, node }) },
    node.kind === "document" &&
      canEdit(node) && {
        label: "Nova versão",
        icon: "upload",
        onSelect: () => {
          versionOf.current = node;
          versionPicker.current?.click();
        },
      },
    canEdit(node) && { label: "Renomear", icon: "pencil", onSelect: () => setModal({ kind: "rename", node }) },
    canEdit(node) && { label: "Mover", icon: "folder", onSelect: () => setModal({ kind: "move", node }) },
    node.level === "manage" && { label: "Acesso", icon: "lock", onSelect: () => setModal({ kind: "access", node }) },
    canEdit(node) && "separator",
    canEdit(node) && { label: "Arquivar", icon: "archive", danger: true, onSelect: () => setModal({ kind: "archive", node }) },
  ];

  // Each row with the folder a drop on it goes to; a document's children are an email's attachments.
  const rows: { node: LibraryNode; depth: number; folder: number | null; attachment: boolean }[] = [];
  const walk = (parent: LibraryNode | null, folder: number | null, depth: number) => {
    for (const n of byParent.get(parent?.id ?? null) ?? []) {
      const into = n.kind === "folder" ? n.id : folder;
      rows.push({ node: n, depth, folder: into, attachment: parent?.kind === "document" });
      if (expanded.has(n.id)) walk(n, into, depth + 1);
    }
  };
  walk(null, null, 0);

  const pane: Pane = { open: (t) => t.kind === "node" && go({ screen: "library", open: t.id }), current: open === null ? null : { kind: "node", id: open } };

  const tree = (
    <div className="page">
      <div className="page-inner">
        <h1 className="page-title">Base de conhecimento</h1>
        <div
          className={`tree${drop === null ? " dropping" : ""}`}
          role="tree"
          onDragOver={onDragOver}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(undefined)}
          onDrop={onDrop}
        >
          <MenuButton
            label="Novo"
            icon={null}
            align="start"
            className="row row-new"
            text={
              <>
                <span className="row-toggle leaf" />
                <Icon name="plus" size={16} />
                <span className="row-name">Novo</span>
              </>
            }
            items={addItems(null)}
          />
          {nodes === null && <p className="tree-empty loading">Carregando…</p>}
          {rows.map(({ node, depth, folder, attachment }) => (
            <Row
              key={node.id}
              node={node}
              depth={depth}
              open={expanded.has(node.id)}
              folder={folder}
              attachment={attachment}
              selected={node.id === open}
              dropping={drop === node.id && node.kind === "folder"}
              hasChildren={(byParent.get(node.id)?.length ?? 0) > 0}
              onToggle={() => toggle(node.id)}
              onOpen={() => (node.kind === "folder" ? toggle(node.id) : go({ screen: "library", open: node.id }))}
              onRetry={() => act(api<LibraryNode>(`/library/nodes/${node.id}/retry`, { method: "POST" }), one)}
              add={node.kind === "folder" && canEdit(node) ? addItems(node.id) : null}
              more={moreItems(node)}
            />
          ))}
          {drop !== undefined && <div className="drop-hint">Soltar em {drop === null ? "Base de conhecimento" : (byId.get(drop)?.name ?? "")}</div>}
        </div>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            send([...(e.target.files ?? [])], pickInto.current);
            e.target.value = "";
          }}
        />
        <input
          ref={versionPicker}
          type="file"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            const node = versionOf.current;
            e.target.value = "";
            if (!file || !node) return;
            const form = new FormData();
            form.set("file", file);
            act(api<LibraryNode>(`/library/nodes/${node.id}/version`, { body: form }), one, `Nova versão de ${node.name} enviada`);
          }}
        />
      </div>
    </div>
  );

  return (
    <PaneContext.Provider value={pane}>
      <Split remember="library" main={tree} pane={open === null ? null : <OriginalPane key={open} target={{ kind: "node", id: open }} onClose={() => go({ screen: "library", open: null })} onOpen={pane.open} />} />

      {modal?.kind === "folder" && (
        <AskName
          title="Nova pasta"
          action="Criar"
          onClose={() => setModal(null)}
          onSubmit={async (name) => {
            await act(api<LibraryNode>("/library/folders", { body: { parent: modal.parent, name } }), one);
            if (modal.parent !== null) toggle(modal.parent, true);
          }}
        />
      )}
      {modal?.kind === "rename" && (
        <AskName
          title="Renomear"
          initial={modal.node.name}
          action="Renomear"
          onClose={() => setModal(null)}
          onSubmit={async (name) => {
            one(await api<LibraryNode>(`/library/nodes/${modal.node.id}`, { method: "PATCH", body: { name } }));
          }}
        />
      )}
      {modal?.kind === "note" && <NoteEditor parent={modal.parent} node={modal.node} onClose={() => setModal(null)} onSaved={one} />}
      {modal?.kind === "move" && <MoveDialog node={modal.node} byParent={byParent} onClose={() => setModal(null)} onMove={(parent) => act(api<LibraryNode>(`/library/nodes/${modal.node.id}`, { method: "PATCH", body: { parent } }), one, `${modal.node.name} movido`)} />}
      {modal?.kind === "archive" && (
        <Dialog title={`Arquivar ${modal.node.name}?`} onClose={() => setModal(null)}>
          <p className="meta">Deixa de aparecer na base e nas pesquisas.</p>
          <div className="actions">
            <button className="btn" onClick={() => setModal(null)}>
              Cancelar
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                setModal(null);
                if (open === modal.node.id) go({ screen: "library", open: null });
                const id = modal.node.id;
                act(api(`/library/nodes/${id}/archive`, { method: "POST" }), () => removeNode(id), `${modal.node.name} arquivado`);
              }}
            >
              Arquivar
            </button>
          </div>
        </Dialog>
      )}
      {modal?.kind === "access" && <Access node={modal.node} onClose={() => setModal(null)} />}
    </PaneContext.Provider>
  );
}

function Row({
  node,
  depth,
  open,
  folder,
  attachment,
  selected,
  dropping,
  hasChildren,
  onToggle,
  onOpen,
  onRetry,
  add,
  more,
}: {
  node: LibraryNode;
  depth: number;
  open: boolean;
  folder: number | null;
  attachment: boolean;
  selected: boolean;
  dropping: boolean;
  hasChildren: boolean;
  onToggle(): void;
  onOpen(): void;
  onRetry(): void;
  add: MenuItem[] | null;
  more: MenuItem[];
}) {
  const v = node.version;
  const status = node.ingest && node.ingest.state !== "done" ? ingestLabel(node.ingest) : null;
  return (
    <div
      className={`row${dropping ? " dropping" : ""}`}
      style={{ "--depth": depth } as CSSProperties}
      role="treeitem"
      aria-selected={selected}
      aria-expanded={hasChildren ? open : undefined}
      data-into={folder ?? ""}
      onClick={onOpen}
    >
      <button
        className={`row-toggle${hasChildren ? "" : " leaf"}`}
        aria-label={open ? "Recolher" : "Expandir"}
        aria-expanded={open}
        tabIndex={hasChildren ? 0 : -1}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        <Icon name="chevron-right" size={14} />
      </button>
      <span className="row-icon">
        <Icon name={attachment ? "clip" : iconOf(node)} size={16} />
      </span>
      <span className="row-name" title={node.name}>
        {node.name}
      </span>
      {v && v.n > 1 && <span className="row-version">v{v.n}</span>}
      <span className="row-fill" />
      {status && (
        <span className={`row-status${node.ingest!.state === "failed" ? " failed" : ""}`} title={node.ingest!.error ?? undefined}>
          {status.running ? <span className="spinner" /> : <Icon name="alert" size={14} />}
          {status.text}
          {node.ingest!.state === "failed" && (
            <button
              className="btn btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                onRetry();
              }}
            >
              Tentar de novo
            </button>
          )}
        </span>
      )}
      {v && (
        <span className="row-when" title={`v${v.n}${v.createdBy ? ` · ${v.createdBy}` : ""} · ${bytes(v.size)}`}>
          {ago(v.createdAt)}
        </span>
      )}
      <span className="row-tools" onClick={(e) => e.stopPropagation()}>
        {add && <MenuButton label="Adicionar aqui" icon="plus" items={add} />}
        <MenuButton label="Mais ações" items={more} />
      </span>
    </div>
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
      <div className="tree" role="listbox" aria-label="Destino">
        <div className="row" role="option" aria-selected={target === null} onClick={() => setTarget(null)}>
          <span className="row-icon">
            <Icon name="book" size={16} />
          </span>
          <span className="row-name">Base de conhecimento</span>
        </div>
        {rows.map(({ node: f, depth }) => (
          <div key={f.id} className="row" role="option" aria-selected={target === f.id} aria-disabled={f.level === "read"} style={{ "--depth": depth } as CSSProperties} onClick={() => f.level !== "read" && setTarget(f.id)}>
            <span className="row-icon">
              <Icon name="folder" size={16} />
            </span>
            <span className={`row-name${f.level === "read" ? " faint" : ""}`}>{f.name}</span>
          </div>
        ))}
      </div>
      <div className="actions">
        <button className="btn" onClick={onClose}>
          Cancelar
        </button>
        <button
          className="btn btn-primary"
          disabled={target === node.parent}
          onClick={() => {
            onClose();
            onMove(target);
          }}
        >
          Mover
        </button>
      </div>
    </Dialog>
  );
}
