// Rendered Markdown whose citations and links open what they name in the pane beside the screen: a
// citation opens the original at its quote (its source shows on hover, a scan's passage cropped from
// the page), a document link the document, a result link the result.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { api, fileUrl, type Box, type Evidence, type LibraryNode } from "./api.ts";
import { MatterContext, nodeOfPath, useApp, usePane } from "./context.tsx";
import { baseName, readable } from "./format.ts";
import { Icon, iconOf } from "./icons.tsx";
import { parseRef, renderInline, renderMarkdown, type Cites } from "./markdown.ts";
import { go } from "./router.ts";

/** The numbers shared by the parts of one text rendered apart (a diff's cells). */
export const CitesContext = createContext<Cites | null>(null);

const fetched = new Map<string, Promise<Evidence>>();

/** An evidence by id, with what the viewer needs to show it, asked once of the API. */
export function loadEvidence(id: string): Promise<Evidence> {
  let p = fetched.get(id);
  if (!p) {
    p = api<Evidence>(`/evidence/${encodeURIComponent(id)}`);
    p.catch(() => fetched.delete(id));
    fetched.set(id, p);
  }
  return p;
}

type Hover = { x: number; y: number; below: boolean; id: string; evidence: Evidence | null };

export function Markdown({ text, inline = false, className = "" }: { text: string; inline?: boolean; className?: string }) {
  const app = useApp();
  const pane = usePane();
  const matter = useContext(MatterContext);
  const shared = useContext(CitesContext);
  const workTitle = matter?.title;
  const html = useMemo(() => {
    const env = { cites: shared ?? undefined, workTitle };
    return inline ? renderInline(text, env) : renderMarkdown(text, env);
  }, [text, inline, shared, workTitle]);
  const [hover, setHover] = useState<Hover | null>(null);
  const hovered = useRef<string | null>(null);
  const root = useRef<HTMLElement | null>(null);

  // The citation whose source the pane shows is marked.
  const active = pane?.current?.kind === "evidence" ? pane.current.id : null;
  useEffect(() => {
    root.current?.querySelectorAll<HTMLElement>(".cite").forEach((el) => el.classList.toggle("active", el.dataset.ref === active));
  }, [html, active]);

  const onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-ref]");
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const ref = parseRef(el.dataset.ref!);
    if (!ref) return;
    if (ref.kind === "evidence") {
      setHover(null);
      pane?.open({ kind: "evidence", id: ref.target });
    } else if (ref.kind === "work") matter?.openWork(ref.target);
    else {
      const node = nodeOfPath(app.nodes, ref.target);
      if (!node) app.notify("Documento fora do seu acesso ou não encontrado.");
      else if (pane) pane.open({ kind: "node", id: node.id });
      else go({ screen: "library", open: node.id });
    }
  };

  const onOver = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>(".cite");
    const id = el?.dataset.ref ?? null;
    if (id === hovered.current) return;
    hovered.current = id;
    if (!el || !id) return setHover(null);
    const r = el.getBoundingClientRect();
    const below = r.top < 360;
    setHover({ x: Math.max(8, Math.min(r.left - 24, window.innerWidth - 400)), y: below ? r.bottom + 6 : r.top - 6, below, id, evidence: null });
    loadEvidence(id).then(
      (ev) => setHover((h) => (h && h.id === id ? { ...h, evidence: ev } : h)),
      () => {},
    );
  };

  const Tag = inline ? "span" : "div";
  return (
    <>
      <Tag
        ref={(el: HTMLElement | null) => {
          root.current = el;
        }}
        className={`${inline ? "" : "markdown "}${className}`}
        onClick={onClick}
        onMouseOver={onOver}
        onMouseLeave={() => {
          hovered.current = null;
          setHover(null);
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {hover && (
        <div className="pop" style={{ left: hover.x, top: hover.y, transform: hover.below ? undefined : "translateY(-100%)" }} role="tooltip">
          {hover.evidence ? <SourceCard evidence={hover.evidence} /> : <div className="source-card loading">Carregando…</div>}
        </div>
      )}
    </>
  );
}

/** Where a citation comes from: the document, the section and page, the passage, and the quote. */
export function SourceCard({ evidence }: { evidence: Evidence }) {
  const app = useApp();
  if (!evidence.readable)
    return (
      <div className="source-card">
        <div className="source-doc">
          <Icon name="lock" size={14} />
          <span>Fonte fora do seu acesso</span>
        </div>
      </div>
    );
  const { doc, section } = whereOf(evidence, app.nodes);
  const page = evidence.boxes[0]?.page ?? evidence.pages[0];
  const image = evidence.view?.kind === "pages" ? evidence.view.pages.find((p) => p.n === page)?.image : undefined;
  const boxes = evidence.boxes.filter((b) => b.page === page).map((b) => b.box);
  const where = [section.split(" › ").at(-1), evidence.pages.length > 0 && pagesLabel(evidence.pages)].filter(Boolean).join(" · ");
  return (
    <div className="source-card">
      <div className="source-doc">
        <Icon name={iconOf({ kind: "document", name: doc })} size={14} />
        <span>{doc}</span>
      </div>
      {where && <div className="source-where">{where}</div>}
      {image && boxes.length > 0 && <Crop image={image} boxes={boxes} />}
      <q className="source-quote">
        <mark>{readable(evidence.quote)}</mark>
      </q>
      {!evidence.exact && <span className="source-approx">Trecho aproximado</span>}
    </div>
  );
}

// The card's inner width, which the crop is drawn at, and the least height it shows (a line's
// quote keeps the lines around it).
const CROP_W = 356;
const CROP_MIN_H = 84;

/** The part of the page the quote's boxes lie in, a little around them, zoomed to the card's width, the boxes marked. */
function Crop({ image, boxes }: { image: string; boxes: Box[] }) {
  const [ratio, setRatio] = useState(1.414);
  const left = Math.max(0, Math.min(...boxes.map((b) => b[0])) - 0.03);
  const right = Math.min(1, Math.max(...boxes.map((b) => b[0] + b[2])) + 0.03);
  // The page drawn so the region's width fills the card: units of page width and height in pixels.
  const w = CROP_W / (right - left);
  const h = w * ratio;
  const y0 = Math.min(...boxes.map((b) => b[1]));
  const y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
  const pad = Math.max(0.015, (CROP_MIN_H / h - (y1 - y0)) / 2);
  const top = Math.max(0, y0 - pad);
  const bottom = Math.min(1, y1 + pad);
  return (
    <div className="source-crop" style={{ height: Math.min(180, (bottom - top) * h) }}>
      <img src={fileUrl(image)} alt="" style={{ width: w, left: -left * w, top: -top * h }} onLoad={(e) => setRatio(e.currentTarget.naturalHeight / e.currentTarget.naturalWidth)} />
      {boxes.map((b, i) => (
        <span key={i} className="ev-box" style={{ left: (b[0] - left) * w, top: (b[1] - top) * h, width: b[2] * w, height: b[3] * h }} />
      ))}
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
  if (node && (evidence.path === `library/${node.path}` || evidence.path.startsWith(`library/${node.path}/`))) {
    return { doc: node.name, section: evidence.path.slice(`library/${node.path}`.length + 1).split("/").filter(Boolean).join(" › ") };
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
