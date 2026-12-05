// The original of a document, in a pane: pages with the quote's boxes drawn over them, a DOCX with
// the quote marked, a sheet with its row marked, an email's headers and body, a note rendered. Opened
// at an evidence, its quote stays above the original, which scrolls to it.
import { renderAsync } from "docx-preview";
import { Fragment, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { fileUrl, message, type Evidence, type View } from "./api.ts";
import { MatterContext, useApp, type PaneTarget } from "./context.tsx";
import { ago, displayName, norm, readable } from "./format.ts";
import { Icon, iconOf } from "./icons.tsx";
import { Markdown, pagesLabel, whereOf } from "./Markdown.tsx";
import { loadEvidence, loadView, useStore, viewKey } from "./store.ts";
import { PaneHead } from "./ui.tsx";

type Loaded = { view: View | null; evidence: Evidence | null; title: string; where: string; quote: string | null };

export function OriginalPane({ target, onClose, onBack, onOpen }: { target: { kind: "node"; id: number } | { kind: "evidence"; id: string }; onClose(): void; onBack?: () => void; onOpen(t: PaneTarget): void }) {
  const app = useApp();
  const matter = useContext(MatterContext);
  const nodeId = target.kind === "node" ? target.id : null;
  const evidenceId = target.kind === "evidence" ? target.id : null;
  // What the store already holds shows at once; only what was never seen is asked for.
  const key = useStore(() => (nodeId === null ? null : viewKey(nodeId)));
  const keptView = useStore((d) => (key ? d.views[key] : undefined));
  const storedEvidence = useStore((d) => (evidenceId ? d.evidence[evidenceId] : undefined));
  // A matter's own evidence came with its latest state, so it goes first.
  const keptEvidence = (evidenceId ? matter?.evidence(evidenceId) : undefined) ?? storedEvidence;
  const [asked, setAsked] = useState<View | Evidence | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (evidenceId !== null) {
      if (!keptEvidence) loadEvidence(evidenceId).then(setAsked, (err) => setError(message(err)));
    } else if (!keptView) loadView(nodeId!).then(setAsked, (err) => setError(message(err)));
    // Asked again when the document's version (or the end of its input) gives it a new key.
  }, [nodeId, evidenceId, key]);

  let loaded: Loaded | null = null;
  if (evidenceId !== null) {
    const ev = keptEvidence ?? (asked as Evidence | null);
    if (ev) {
      const { doc, section } = whereOf(ev, app.nodes);
      loaded = { view: ev.view, evidence: ev, title: doc, where: section, quote: ev.quote };
    }
  } else {
    const view = keptView ?? (asked as View | null);
    const node = app.nodes?.find((n) => n.id === nodeId);
    const v = node?.version;
    const where = [node?.path.split("/").slice(0, -1).join(" / "), v && ago(v.createdAt), v?.createdBy].filter(Boolean).join(" · ");
    if (view) loaded = { view, evidence: null, title: node?.name ?? "Documento", where, quote: null };
  }

  const ev = loaded?.evidence ?? null;
  const denied = ev !== null && !ev.readable;
  const title = denied ? "Fonte fora do seu acesso" : loaded ? displayName(loaded.title) : error ? "Não foi possível abrir" : "Abrindo…";

  return (
    <>
      <PaneHead icon={denied ? "lock" : iconOf({ kind: "document", name: loaded?.title ?? "" })} title={title} onClose={onClose} onBack={onBack}>
        {loaded?.view && !denied && (
          <a className="btn btn-icon" href={fileUrl(loaded.view.file)} download={loaded.title} aria-label="Baixar o original" title="Baixar o original">
            <Icon name="download" size={16} />
          </a>
        )}
      </PaneHead>
      {loaded?.where && !denied && <div className="doc-meta">{loaded.where}</div>}
      {ev && !denied && (
        <div className="quote-bar">
          <q className="marked">{readable(ev.quote)}</q>
          <span className="meta">
            {[ev.pages.length > 0 && pagesLabel(ev.pages), !ev.exact && "trecho aproximado"].filter(Boolean).join(" · ")}
          </span>
        </div>
      )}
      <div className="pane-body">
        {error && <p className="error pane-pad">{error}</p>}
        {denied && <p className="empty pane-pad">Peça acesso a quem gerencia a pasta.</p>}
        {!loaded && !error && <p className="loading pane-pad">Carregando…</p>}
        {loaded && !denied && !loaded.view && <p className="empty pane-pad">Sem visualização.</p>}
        {loaded?.view && !denied && <Body view={loaded.view} evidence={ev} quote={loaded.quote} onOpen={onOpen} />}
      </div>
    </>
  );
}

function Body({ view, evidence, quote, onOpen }: { view: View; evidence: Evidence | null; quote: string | null; onOpen(t: PaneTarget): void }) {
  switch (view.kind) {
    case "pages":
      return <Pages view={view} evidence={evidence} />;
    case "docx":
      return <Docx file={view.file} quote={quote} />;
    case "sheet":
      return <Sheet view={view} quote={quote} />;
    case "email":
      return <Email view={view} quote={quote} onOpen={onOpen} />;
    case "markdown":
      return (
        <Marked quote={quote} className="pane-pad">
          <Markdown text={view.text} />
        </Marked>
      );
  }
}

function Pages({ view, evidence }: { view: Extract<View, { kind: "pages" }>; evidence: Evidence | null }) {
  const focus = evidence?.boxes[0]?.page ?? evidence?.pages[0] ?? null;
  const target = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  const toFocus = () => {
    if (scrolled.current || !target.current) return;
    scrolled.current = true;
    // The first box of the quote, a little below the top of the sheet.
    const box = target.current.querySelector<HTMLElement>(".ev-box");
    (box ?? target.current).scrollIntoView({ block: box ? "center" : "start" });
  };
  return (
    <div className="pages">
      {view.pages.map((p) => {
        const boxes = evidence?.boxes.filter((b) => b.page === p.n) ?? [];
        return (
          <figure key={p.n} className="pdf-page" ref={p.n === focus ? target : undefined}>
            <div className="pdf-frame">
              <img
                src={fileUrl(p.image)}
                alt={`Página ${p.n}`}
                loading={p.n === focus || focus === null ? "eager" : "lazy"}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  img.parentElement!.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
                  if (p.n === focus) toFocus();
                }}
              />
              {boxes.map((b, i) => (
                <span key={i} className="ev-box" style={{ left: `${b.box[0] * 100}%`, top: `${b.box[1] * 100}%`, width: `${b.box[2] * 100}%`, height: `${b.box[3] * 100}%` }} />
              ))}
            </div>
            <figcaption>{p.n}</figcaption>
          </figure>
        );
      })}
    </div>
  );
}

function Docx({ file, quote }: { file: string; quote: string | null }) {
  const body = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | string>("loading");
  useEffect(() => {
    let live = true;
    (async () => {
      const res = await fetch(fileUrl(file));
      if (!res.ok) throw new Error(`Erro ${res.status} ao baixar o arquivo.`);
      const blob = await res.blob();
      if (!live || !body.current) return;
      body.current.innerHTML = "";
      await renderAsync(blob, body.current, undefined, { className: "docx", inWrapper: true, breakPages: true, renderChanges: true, renderComments: true, ignoreLastRenderedPageBreak: true });
      if (!live || !body.current) return;
      const mark = quote ? markText(body.current, quote) : null;
      mark?.scrollIntoView({ block: "center" });
      setState(quote && !mark ? "missing" : "ready");
    })().catch((err) => live && setState(message(err)));
    return () => {
      live = false;
    };
  }, [file, quote]);
  return (
    <div className="docx-view">
      {state === "loading" && <p className="loading">Carregando…</p>}
      {state === "missing" && <p className="meta">Trecho não encontrado no documento; veja a citação acima.</p>}
      {state !== "loading" && state !== "ready" && state !== "missing" && <p className="error">{state}</p>}
      <div ref={body} />
    </div>
  );
}

function Sheet({ view, quote }: { view: Extract<View, { kind: "sheet" }>; quote: string | null }) {
  const hit = (row: string[]) => quote !== null && rowMatches(row, quote);
  const first = Math.max(0, quote ? view.sheets.findIndex((s) => s.rows.some(hit)) : 0);
  const [tab, setTab] = useState(first);
  const sheet = view.sheets[tab];
  const marked = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    marked.current?.scrollIntoView({ block: "center" });
  }, [tab]);
  if (!sheet) return <p className="empty pane-pad">Planilha vazia.</p>;
  const [head, ...rows] = sheet.rows;
  return (
    <div className="sheet-view">
      {view.sheets.length > 1 && (
        <div className="tabs" role="tablist">
          {view.sheets.map((s, i) => (
            <button key={s.name} role="tab" className="btn btn-sm" aria-selected={i === tab} onClick={() => setTab(i)}>
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div className="grid-scroll">
        <table className="grid">
          {head && (
            <thead>
              <tr>
                <th className="grid-n" />
                {head.map((c, i) => (
                  <th key={i}>{c}</th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((r, i) => {
              const on = hit(r);
              return (
                <tr key={i} className={on ? "hit" : ""} ref={on ? marked : undefined}>
                  <th className="grid-n">{i + 2}</th>
                  {r.map((c, j) => (
                    <td key={j}>{c}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A row holds the quote when its cells, read in a line, contain it, or when every cell the quote names is one of the row's. */
function rowMatches(row: string[], quote: string): boolean {
  const q = norm(quote.replace(/\|/g, " "));
  if (!q) return false;
  const cells = row.map(norm).filter(Boolean);
  if (cells.length === 0) return false;
  if (norm(cells.join(" ")).includes(q)) return true;
  const named = quote.split("|").map(norm).filter(Boolean);
  return named.length > 1 && named.every((c) => cells.includes(c));
}

function Email({ view, quote, onOpen }: { view: Extract<View, { kind: "email" }>; quote: string | null; onOpen(t: PaneTarget): void }) {
  return (
    <div className="email-view">
      <dl className="email-head">
        {view.headers.map((h, i) => (
          <Fragment key={i}>
            <dt>{h.name}</dt>
            <dd>{h.value}</dd>
          </Fragment>
        ))}
      </dl>
      <Marked quote={quote} className="email-body">
        <div>{view.body}</div>
      </Marked>
      {view.attachments.length > 0 && (
        <div className="attachments">
          {view.attachments.map((a) => (
            <button key={a.id} className="doc-chip" onClick={() => onOpen({ kind: "node", id: a.id })}>
              <Icon name="clip" size={14} />
              {a.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** What it holds, with the quote marked in its text once it is drawn. */
function Marked({ quote, className, children }: { quote: string | null; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!quote || !ref.current) return;
    markText(ref.current, quote)?.scrollIntoView({ block: "center" });
  }, [quote]);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

// Markdown punctuation the quote may carry and the rendered text does not.
const IGNORED = /[*_#|>`]/;

/**
 * Marks the first occurrence of `quote` in the text under `root`, across elements, comparing as
 * `norm` does and ignoring Markdown punctuation. Falls back to the quote's first words.
 */
export function markText(root: HTMLElement, quote: string): HTMLElement | null {
  const map: { node: Text; at: number }[] = [];
  let flat = "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const text = node.data;
    for (let i = 0; i < text.length; i++) {
      const c = text[i]!;
      if (IGNORED.test(c)) continue;
      if (/\s/.test(c)) {
        if (flat.length === 0 || flat.endsWith(" ")) continue;
        flat += " ";
      } else flat += c.toLowerCase();
      map.push({ node, at: i });
    }
  }
  const q = norm(quote.replace(new RegExp(IGNORED.source, "g"), ""));
  let start = flat.indexOf(q);
  let length = q.length;
  if (start < 0) {
    const head = q.split(" ").slice(0, 6).join(" ");
    start = head.length > 12 ? flat.indexOf(head) : -1;
    length = head.length;
  }
  if (start < 0) return null;
  // One range per text node the match crosses, wrapped from the last so offsets stay valid.
  const spans = new Map<Text, { from: number; to: number }>();
  for (let i = start; i < start + length; i++) {
    const { node, at } = map[i]!;
    const s = spans.get(node);
    if (s) s.to = at + 1;
    else spans.set(node, { from: at, to: at + 1 });
  }
  let first: HTMLElement | null = null;
  for (const [node, { from, to }] of [...spans].reverse()) {
    const range = document.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    const mark = document.createElement("mark");
    mark.className = "hit";
    range.surroundContents(mark);
    first = mark;
  }
  return first;
}
