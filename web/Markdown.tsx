// Rendered Markdown whose chips open what they name: an evidence in the viewer at its boxes (its
// quote shown on hover), a document in the viewer, a result in the matter's panel.
import { useContext, useMemo, useRef, useState, type MouseEvent } from "react";
import { api, type Evidence, type LibraryNode } from "./api.ts";
import { MatterContext, nodeOfPath, useApp } from "./context.tsx";
import { baseName } from "./format.ts";
import { parseRef, renderInline, renderMarkdown } from "./markdown.ts";

const fetched = new Map<string, Promise<Evidence>>();

/** An evidence by id: from the matter when it has it, else asked once of the API. */
export function loadEvidence(id: string): Promise<Evidence> {
  let p = fetched.get(id);
  if (!p) {
    p = api<Evidence>(`/evidence/${encodeURIComponent(id)}`);
    p.catch(() => fetched.delete(id));
    fetched.set(id, p);
  }
  return p;
}

type Peek = { x: number; y: number; below: boolean; id: string; evidence: Evidence | null };

export function Markdown({ text, inline = false, className = "" }: { text: string; inline?: boolean; className?: string }) {
  const app = useApp();
  const matter = useContext(MatterContext);
  const html = useMemo(() => (inline ? renderInline(text) : renderMarkdown(text)), [text, inline]);
  const [peek, setPeek] = useState<Peek | null>(null);
  const hovered = useRef<string | null>(null);

  const onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-ref]");
    if (!el) return;
    e.preventDefault();
    const ref = parseRef(el.dataset.ref!);
    if (!ref) return;
    if (ref.kind === "evidence") app.openViewer({ kind: "evidence", id: ref.target });
    else if (ref.kind === "work") matter?.openWork(ref.target);
    else {
      const node = nodeOfPath(app.nodes, ref.target);
      if (node) app.openViewer({ kind: "node", id: node.id });
      else app.notify("Documento fora do seu acesso ou não encontrado.");
    }
  };

  const onOver = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>(".chip-evidence");
    const id = el?.dataset.ref ?? null;
    if (id === hovered.current) return;
    hovered.current = id;
    if (!el || !id) return setPeek(null);
    const r = el.getBoundingClientRect();
    const below = r.top < 240;
    const known = matter?.evidence(id) ?? null;
    setPeek({ x: Math.min(r.left, window.innerWidth - 360), y: below ? r.bottom + 6 : r.top - 6, below, id, evidence: known });
    if (!known)
      loadEvidence(id).then(
        (ev) => setPeek((p) => (p && p.id === id ? { ...p, evidence: ev } : p)),
        () => {},
      );
  };

  const Tag = inline ? "span" : "div";
  return (
    <>
      <Tag
        className={`${inline ? "" : "markdown "}${className}`}
        onClick={onClick}
        onMouseOver={onOver}
        onMouseLeave={() => {
          hovered.current = null;
          setPeek(null);
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {peek && (
        <div className={`peek${peek.below ? "" : " peek-above"}`} style={{ left: peek.x, top: peek.y }} role="tooltip">
          {peek.evidence ? <EvidenceSummary evidence={peek.evidence} /> : <span className="meta">Carregando {peek.id}…</span>}
        </div>
      )}
    </>
  );
}

export function EvidenceSummary({ evidence }: { evidence: Evidence }) {
  const app = useApp();
  if (!evidence.readable) return <p className="denied">Fonte fora do seu acesso</p>;
  const { doc, section } = whereOf(evidence, app.nodes);
  return (
    <div className="ev-summary">
      <span>
        <q className="marked">{evidence.quote}</q>
      </span>
      <div className="ev-where">
        <span className="ev-doc">{doc}</span>
        {evidence.pages.length > 0 && <span className="meta">{pagesLabel(evidence.pages)}</span>}
      </div>
      {section && <div className="meta ev-section">{section}</div>}
    </div>
  );
}

/**
 * The document an evidence lies in and the section titles under it. The library names the document
 * when the person reads it; otherwise the last path part with an extension does (an attachment lies
 * under its email, both with extensions).
 */
export function whereOf(evidence: Pick<Evidence, "path" | "doc">, nodes: LibraryNode[] | null): { doc: string; section: string } {
  const node = nodes?.find((n) => n.id === evidence.doc);
  if (node && (evidence.path === node.path || evidence.path.startsWith(`${node.path}/`))) {
    return { doc: node.name, section: evidence.path.slice(node.path.length + 1).split("/").filter(Boolean).join(" › ") };
  }
  const parts = evidence.path.split("/");
  const i = parts.findLastIndex((p) => /\.[a-z0-9]{2,5}$/i.test(p));
  if (i < 0) return { doc: baseName(evidence.path), section: "" };
  return { doc: parts[i]!, section: parts.slice(i + 1).join(" › ") };
}

export function pagesLabel(pages: number[]): string {
  if (pages.length === 1) return `p. ${pages[0]}`;
  return `pp. ${pages[0]}–${pages[pages.length - 1]}`;
}
