// The viewer: a document as its original shows it, opened at the evidence when there is one. Pages
// with the quote's boxes drawn over them, a DOCX with the quote marked, a sheet with its row marked,
// an email's headers and body, a note rendered.
import { renderAsync } from "docx-preview";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, fileUrl, message, type Evidence, type View } from "./api.ts";
import { useApp, type ViewerTarget } from "./context.tsx";
import { norm } from "./format.ts";
import { Icon } from "./icons.tsx";
import { loadEvidence, Markdown, pagesLabel, whereOf } from "./Markdown.tsx";
import { useEscape } from "./ui.tsx";

type Loaded = { view: View | null; evidence: Evidence | null; title: string; path: string; quote: string | null };

export function Viewer({ target, onClose, onOpen }: { target: ViewerTarget; onClose(): void; onOpen(t: ViewerTarget): void }) {
  const app = useApp();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEscape(onClose);

  useEffect(() => {
    setLoaded(null);
    setError(null);
    if (target.kind === "evidence") {
      loadEvidence(target.id).then(
        (ev) => setLoaded({ view: ev.view, evidence: ev, title: whereOf(ev, app.nodes).doc, path: ev.path, quote: ev.quote }),
        (err) => setError(message(err)),
      );
    } else {
      const node = app.nodes?.find((n) => n.id === target.id);
      api<View>(`/library/nodes/${target.id}/view`).then(
        (view) => setLoaded({ view, evidence: null, title: node?.name ?? "Documento", path: node?.path ?? "", quote: target.quote ?? null }),
        (err) => setError(message(err)),
      );
    }
    // Not on `app.nodes`: the library polls, and the viewer keeps what it opened.
  }, [target]);

  const ev = loaded?.evidence ?? null;
  const denied = ev !== null && !ev.readable;
  const docId = ev?.doc ?? (target.kind === "node" ? target.id : null);
  const folder = loaded?.path ? loaded.path.split("/").slice(0, -1).join(" / ") : "";

  return (
    <div className="scrim scrim-sheet" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="sheet" role="dialog" aria-modal="true" aria-label={loaded?.title ?? "Documento"}>
        <header className="sheet-head">
          <div className="sheet-title">
            <h2>{denied ? "Fonte fora do seu acesso" : (loaded?.title ?? (error ? "Não foi possível abrir" : "Abrindo…"))}</h2>
            {!denied && ev && <span className="meta">{whereOf(ev, app.nodes).section || folder}</span>}
            {!denied && !ev && folder && <span className="meta">{folder}</span>}
          </div>
          {ev && !denied && docId !== null && (
            <button className="k-pill k-pill-plain k-pill-small" onClick={() => onOpen({ kind: "node", id: docId })} title="Abrir o documento sem destaque">
              Documento inteiro
            </button>
          )}
          <button className="k-pill k-pill-plain k-pill-round" onClick={onClose} aria-label="Fechar">
            <Icon name="close" />
          </button>
        </header>
        {ev && !denied && (
          <div className="sheet-quote">
            <span className="chip chip-evidence static">{ev.id}</span>
            <span className="sheet-quote-text">
              <q className="marked">{ev.quote}</q>
            </span>
            <span className="meta sheet-quote-meta">
              {ev.pages.length > 0 && pagesLabel(ev.pages)}
              {!ev.exact && <span className="approx">trecho aproximado</span>}
            </span>
          </div>
        )}
        <div className="sheet-body">
          {error && <p className="k-error">{error}</p>}
          {denied && (
            <div className="denied-block">
              <Icon name="lock" size={24} />
              <p>Esta citação vem de um documento que você não pode ler. Peça acesso a quem gerencia a pasta.</p>
            </div>
          )}
          {!loaded && !error && <p className="k-loading">Carregando…</p>}
          {loaded && !denied && !loaded.view && <p className="meta">Este documento ainda não tem visualização.</p>}
          {loaded?.view && !denied && <Body view={loaded.view} evidence={ev} quote={loaded.quote} onOpen={onOpen} />}
        </div>
      </aside>
    </div>
  );
}

function Body({ view, evidence, quote, onOpen }: { view: View; evidence: Evidence | null; quote: string | null; onOpen(t: ViewerTarget): void }) {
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
        <Marked quote={quote} className="sheet-note">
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
          <figure key={p.n} className="page" ref={p.n === focus ? target : undefined}>
            <div className="page-frame">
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
            <figcaption className="meta">Página {p.n}</figcaption>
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
      {state === "loading" && <p className="k-loading">Renderizando o documento…</p>}
      {state === "missing" && <p className="meta approx-line">O trecho não foi localizado no layout do documento; veja a citação acima.</p>}
      {state !== "loading" && state !== "ready" && state !== "missing" && <p className="k-error">{state}</p>}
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
  if (!sheet) return <p className="meta">Planilha vazia.</p>;
  const [head, ...rows] = sheet.rows;
  return (
    <div className="sheet-view">
      {view.sheets.length > 1 && (
        <div className="tabs" role="tablist">
          {view.sheets.map((s, i) => (
            <button key={s.name} role="tab" className="k-pill k-pill-small" aria-selected={i === tab} onClick={() => setTab(i)}>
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

function Email({ view, quote, onOpen }: { view: Extract<View, { kind: "email" }>; quote: string | null; onOpen(t: ViewerTarget): void }) {
  return (
    <div className="email-view">
      <dl className="k-facts email-head">
        {view.headers.map((h, i) => (
          <div key={i} className="k-fact">
            <dt>{h.name}</dt>
            <dd>{h.value}</dd>
          </div>
        ))}
      </dl>
      <Marked quote={quote} className="email-body">
        <div>{view.body}</div>
      </Marked>
      {view.attachments.length > 0 && (
        <div className="email-attachments">
          {view.attachments.map((a) => (
            <button key={a.id} className="k-pill k-pill-fill k-pill-small" onClick={() => onOpen({ kind: "node", id: a.id })}>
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
