// The knowledge base (docs/design.md, section 10): one tree of folders and documents over the whole
// screen, opened by chevrons, with what can be added first and each row's tools on hover. Files
// dropped on a folder go into it. A document opens in a pane beside the tree.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Access } from "./Access.tsx";
import { api, message, type LibraryNode } from "./api.ts";
import { PaneContext, useApp, type Pane } from "./context.tsx";
import { ago, bytes, displayName, ingestLabel, kindLabel, when } from "./format.ts";
import { Icon, iconOf } from "./icons.tsx";
import { go } from "./router.ts";
import { removeNode, upsertNodes } from "./store.ts";
import { AskName, Dialog, MenuButton, Split, type MenuItem } from "./ui.tsx";
import { OriginalPane } from "./Viewer.tsx";

type Modal =
  | { kind: "folder"; parent: number | null }
  | { kind: "rename"; node: LibraryNode }
  | { kind: "move"; node: LibraryNode }
  | { kind: "archive"; node: LibraryNode }
  | { kind: "access"; node: LibraryNode };

const canEdit = (n: LibraryNode | null) => !n || n.level !== "read";

const one = (node: LibraryNode) => upsertNodes([node]);

/** A node's name as the library shows it: a document's without its extension, a folder's whole. */
const shownName = (n: LibraryNode) => (n.kind === "document" ? displayName(n.name) : n.name);

let guesses = 0;
/** A folder or a sent file as it will be, shown at once: a negative id until the server answers. */
function guessNode(parent: LibraryNode | null, name: string, kind: LibraryNode["kind"]): LibraryNode {
  return {
    id: --guesses,
    parent: parent?.id ?? null,
    name,
    kind,
    path: parent ? `${parent.path}/${name}` : name,
    level: parent?.level ?? "manage",
    version: null,
    ingest: kind === "document" ? { state: "queued", step: "upload", detail: null, error: null } : null,
    createdAt: new Date().toISOString(),
  };
}

/** A node renamed or moved, with everything below it, as the server will have it. */
function relocated(nodes: LibraryNode[], node: LibraryNode, change: { name?: string; parent?: LibraryNode | null }): LibraryNode[] {
  const name = change.name ?? node.name;
  const parent = change.parent !== undefined ? change.parent : (nodes.find((n) => n.id === node.parent) ?? null);
  const path = parent ? `${parent.path}/${name}` : name;
  const moved = { ...node, name, parent: parent?.id ?? null, path };
  return [moved, ...nodes.filter((n) => n.path.startsWith(`${node.path}/`)).map((n) => ({ ...n, path: path + n.path.slice(node.path.length) }))];
}

const EXPANDED = "lastral.expanded";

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
  // When each node last changed: a document when its version came, a folder when anything in it
  // last did (or when it was made), as Drive and Dropbox date a folder.
  const changed = useMemo(() => {
    const at = new Map<number, string>();
    for (const n of nodes ?? []) {
      const t = n.version?.createdAt ?? n.createdAt;
      for (let id: number | null = n.id; id !== null; id = byId.get(id)?.parent ?? null) {
        if ((at.get(id) ?? "") >= t && id !== n.id) break;
        if ((at.get(id) ?? "") < t) at.set(id, t);
      }
    }
    return at;
  }, [nodes, byId]);

  // What opens from elsewhere (a link, a mention) shows where it lies.
  useEffect(() => {
    if (open === null) return;
    for (let n = byId.get(open); n && n.parent !== null; n = byId.get(n.parent)) toggle(n.parent, true);
  }, [open, byId]);

  // Writes are optimistic, as in Linear and Notion: `guess` shows the change at once and returns how
  // to take it back; the server's answer then replaces the guess (the rest, such as input steps,
  // arrives through the live stream), and a failure takes the guess back and says why.
  const act = async <T,>(guess: () => () => void, what: () => Promise<T>, apply: (answer: T) => void) => {
    const undo = guess();
    try {
      apply(await what());
    } catch (err) {
      undo();
      app.notify(message(err), "danger");
    }
  };
  const all = () => nodes ?? [];

  const send = async (files: File[], parent: number | null) => {
    if (files.length === 0) return;
    const form = new FormData();
    form.set("parent", parent === null ? "" : String(parent));
    for (const f of files) form.append("file", f);
    if (parent !== null) toggle(parent, true);
    const into = parent === null ? null : (byId.get(parent) ?? null);
    const sent = files.map((f) => guessNode(into, f.name, "document"));
    const forget = () => sent.forEach((n) => removeNode(n.id));
    await act(
      () => (upsertNodes(sent), forget),
      () => api<{ nodes: LibraryNode[] }>("/library/upload", { body: form }),
      (r) => (forget(), upsertNodes(r.nodes)),
    );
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
  ];
  const moreItems = (node: LibraryNode): MenuItem[] => [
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
        {/* The top of the library adds through a button always in sight, as Drive's and Dropbox's
            do; a folder's own "+" shows on hover, a shortcut the button does not depend on. */}
        <div className="page-head">
          <h1 className="page-title">Base de conhecimento</h1>
          <MenuButton
            label="Novo"
            icon={null}
            className="btn btn-primary"
            text={
              <>
                <Icon name="plus" size={16} />
                Novo
              </>
            }
            items={addItems(null)}
          />
        </div>
        <div
          className={`tree${drop === null ? " dropping" : ""}`}
          role="tree"
          onDragOver={onDragOver}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(undefined)}
          onDrop={onDrop}
        >
          <div className="tree-head" aria-hidden="true">
            <span className="tree-head-name">Nome</span>
            <span className="tree-head-kind">Tipo</span>
            <span className="tree-head-when">Modificado</span>
          </div>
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
              changed={changed.get(node.id) ?? null}
              dropping={drop === node.id && node.kind === "folder"}
              hasChildren={(byParent.get(node.id)?.length ?? 0) > 0}
              onToggle={() => toggle(node.id)}
              onOpen={() => (node.kind === "folder" ? toggle(node.id) : node.id > 0 && go({ screen: "library", open: node.id }))}
              onRetry={() =>
                act(
                  () => (one({ ...node, ingest: { state: "queued", step: "retry", detail: null, error: null } }), () => one(node)),
                  () => api<LibraryNode>(`/library/nodes/${node.id}/retry`, { method: "POST" }),
                  one,
                )
              }
              add={node.kind === "folder" && canEdit(node) ? addItems(node.id) : null}
              more={node.id < 0 ? null : moreItems(node)}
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
            const parent = modal.parent;
            const folder = guessNode(parent === null ? null : (byId.get(parent) ?? null), name, "folder");
            if (parent !== null) toggle(parent, true);
            void act(
              () => (one(folder), () => removeNode(folder.id)),
              () => api<LibraryNode>("/library/folders", { body: { parent, name } }),
              (real) => (removeNode(folder.id), one(real)),
            );
          }}
        />
      )}
      {modal?.kind === "rename" && (
        <AskName
          title="Renomear"
          initial={shownName(modal.node)}
          action="Renomear"
          onClose={() => setModal(null)}
          onSubmit={async (name) => {
            // A document's extension is not shown, so it is kept.
            const node = modal.node;
            const hidden = node.name.slice(shownName(node).length);
            const full = name.endsWith(hidden) ? name : name + hidden;
            const before = [node, ...all().filter((n) => n.path.startsWith(`${node.path}/`))];
            void act(
              () => (upsertNodes(relocated(all(), node, { name: full })), () => upsertNodes(before)),
              () => api<LibraryNode>(`/library/nodes/${node.id}`, { method: "PATCH", body: { name: full } }),
              one,
            );
          }}
        />
      )}
      {modal?.kind === "move" && (
        <MoveDialog
          node={modal.node}
          byParent={byParent}
          onClose={() => setModal(null)}
          onMove={(parent) => {
            const node = modal.node;
            const before = [node, ...all().filter((n) => n.path.startsWith(`${node.path}/`))];
            if (parent !== null) toggle(parent, true);
            void act(
              () => (upsertNodes(relocated(all(), node, { parent: parent === null ? null : (byId.get(parent) ?? null) })), () => upsertNodes(before)),
              () => api<LibraryNode>(`/library/nodes/${node.id}`, { method: "PATCH", body: { parent } }),
              one,
            );
          }}
        />
      )}
      {modal?.kind === "archive" && (
        <Dialog title={`Arquivar ${shownName(modal.node)}?`} onClose={() => setModal(null)}>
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
                const node = modal.node;
                const gone = [node, ...all().filter((n) => n.path.startsWith(`${node.path}/`))];
                void act(
                  () => (removeNode(node.id), () => upsertNodes(gone)),
                  () => api(`/library/nodes/${node.id}/archive`, { method: "POST" }),
                  () => {},
                );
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
  changed,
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
  /** When it last changed, or anything in it for a folder. */
  changed: string | null;
  selected: boolean;
  dropping: boolean;
  hasChildren: boolean;
  onToggle(): void;
  onOpen(): void;
  onRetry(): void;
  add: MenuItem[] | null;
  /** None while the node is still being created. */
  more: MenuItem[] | null;
}) {
  const v = node.version;
  const status = node.ingest && node.ingest.state !== "done" ? ingestLabel(node.ingest) : null;
  const name = shownName(node);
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
      <span className="row-name" title={name}>
        {name}
      </span>
      <span className="row-fill" />
      {status && (
        <span className={`row-status${node.ingest!.state === "failed" ? " failed" : ""}`}>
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
      {/* Always there, empty or not, so the columns line up under their heads. */}
      <span className="row-kind">{kindLabel(node)}</span>
      <span className="row-when" title={changed ? [when(changed), v?.createdBy, v && bytes(v.size)].filter(Boolean).join(" · ") : undefined}>
        {changed && ago(changed)}
      </span>
      <span className="row-tools" onClick={(e) => e.stopPropagation()}>
        {add && <MenuButton label="Adicionar aqui" icon="plus" items={add} />}
        {more && <MenuButton label="Mais ações" items={more} />}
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
