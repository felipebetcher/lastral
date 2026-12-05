// Originals that are sheets of paper: a PDF or scan as its page renders, with the quote's boxes drawn
// over them, and a DOCX laid out in pages by docx-preview with the quote marked. Both fit the pane's
// width (up to the reading width), zoom, load lazily and tell the page in view, as pdf.js and Google
// Drive's previews do, with one floating bar at the foot: the page, which takes a number to jump to,
// and the zoom.
import { renderAsync } from "docx-preview";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { fileUrl, message, type Evidence, type View } from "./api.ts";
import { markText, showHit, ViewerBody, ViewerState } from "./frame.tsx";
import { Icon, iconHtml } from "./icons.tsx";

/** Zoom steps, relative to the width that fits the pane. */
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** A page's height over its width until its render says otherwise: A4. */
const A4 = Math.SQRT2;

/**
 * The width a sheet takes: what the pane gives it (measured on a sizer that holds the reading width)
 * times the zoom. A zoom keeps the point at the middle of the view where it was.
 */
function usePaper(scroll: RefObject<HTMLDivElement | null>, sizer: RefObject<HTMLDivElement | null>) {
  const [fit, setFit] = useState(0);
  const [zoom, setZoom] = useState(1);
  const anchor = useRef<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const el = sizer.current!;
    const measure = () => setFit(el.offsetWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = scroll.current;
    const a = anchor.current;
    if (!el || !a) return;
    anchor.current = null;
    el.scrollTop = a.y * el.scrollHeight - el.clientHeight / 2;
    el.scrollLeft = a.x * el.scrollWidth - el.clientWidth / 2;
  }, [zoom]);
  const zoomTo = (next: number) => {
    const el = scroll.current;
    if (el) anchor.current = { y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight, x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth };
    setZoom(next);
  };
  return { width: Math.round(fit * zoom), zoom, zoomTo };
}

/** The page in view: the last whose top is above two fifths of the view. */
function useCurrentPage(scroll: RefObject<HTMLDivElement | null>, total: number): number {
  const [page, setPage] = useState(1);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = el.getBoundingClientRect().top + el.clientHeight * 0.4;
      const pages = el.querySelectorAll<HTMLElement>("[data-page]");
      let n = 1;
      for (const p of pages) {
        if (p.getBoundingClientRect().top > line) break;
        n = Number(p.dataset.page);
      }
      setPage(n);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [total]);
  return page;
}

function toPage(scroll: HTMLElement | null, n: number) {
  scroll?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ block: "start" });
}

/** The floating bar of paper: the page in view (typed to jump), and the zoom (its percentage fits the pane again). */
function PaperBar({ page, total, onPage, zoom, onZoom }: { page: number; total: number; onPage(n: number): void; zoom: number; onZoom(z: number): void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const at = ZOOMS.indexOf(zoom);
  return (
    <>
      {total > 0 && (
        <label className="viewer-bar-page">
          <input
            inputMode="numeric"
            aria-label="Ir à página"
            value={typed ?? String(page)}
            style={{ width: `${String(total).length + 1}ch` }}
            onFocus={(e) => {
              setTyped(String(page));
              e.currentTarget.select();
            }}
            onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))}
            onBlur={() => setTyped(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const n = Number(typed);
                if (n >= 1 && n <= total) onPage(n);
                e.currentTarget.blur();
              } else if (e.key === "Escape") e.currentTarget.blur();
            }}
          />
          <span>de {total}</span>
        </label>
      )}
      <span className="viewer-bar-sep" />
      <button className="btn btn-sm btn-icon" disabled={at <= 0} onClick={() => onZoom(ZOOMS[at - 1]!)} aria-label="Diminuir" title="Diminuir">
        <Icon name="minus" size={16} />
      </button>
      <button className="btn btn-sm viewer-bar-zoom" onClick={() => onZoom(1)} title="Ajustar à largura">
        {Math.round(zoom * 100)}%
      </button>
      <button className="btn btn-sm btn-icon" disabled={at >= ZOOMS.length - 1} onClick={() => onZoom(ZOOMS[at + 1]!)} aria-label="Aumentar" title="Aumentar">
        <Icon name="plus" size={16} />
      </button>
    </>
  );
}

export function Pages({ view, evidence }: { view: Extract<View, { kind: "pages" }>; evidence: Evidence | null }) {
  const scroll = useRef<HTMLDivElement>(null);
  const sizer = useRef<HTMLDivElement>(null);
  const { width, zoom, zoomTo } = usePaper(scroll, sizer);
  const page = useCurrentPage(scroll, view.pages.length);
  // Each page's shape once its render loads; until then, the shape of the first one loaded.
  const [ratios, setRatios] = useState<Record<number, number>>({});
  const guess = Object.values(ratios)[0] ?? A4;
  const focus = evidence?.boxes[0]?.page ?? evidence?.pages[0] ?? null;
  const placed = useRef(false);

  // The page of the quote comes into view as soon as there is room; its boxes once its render is in.
  useLayoutEffect(() => {
    if (width > 0 && focus !== null && !placed.current) toPage(scroll.current, focus);
  }, [width > 0]);

  return (
    <ViewerBody kind="paper" ref={scroll} bar={<PaperBar page={page} total={view.pages.length} onPage={(n) => toPage(scroll.current, n)} zoom={zoom} onZoom={zoomTo} />}>
      <div ref={sizer} className="paper-fit" />
      {width > 0 &&
        view.pages.map((p) => {
          const boxes = evidence?.boxes.filter((b) => b.page === p.n) ?? [];
          return (
            <div key={p.n} className="paper-page" data-page={p.n} style={{ width, aspectRatio: `1 / ${ratios[p.n] ?? guess}` }}>
              <img
                src={fileUrl(p.image)}
                alt={`Página ${p.n}`}
                loading={p.n === focus || (focus === null && p.n <= 2) ? "eager" : "lazy"}
                decoding="async"
                onLoad={(e) => {
                  const img = e.currentTarget;
                  const r = img.naturalHeight / img.naturalWidth;
                  setRatios((m) => (m[p.n] === r ? m : { ...m, [p.n]: r }));
                  if (p.n === focus && !placed.current) {
                    placed.current = true;
                    // After the page took its own shape.
                    requestAnimationFrame(() => showHit(scroll.current) || toPage(scroll.current, p.n));
                  }
                }}
              />
              {boxes.map((b, i) => (
                <span key={i} className={`ev-box${i === 0 && p.n === focus ? " hit" : ""}`} style={{ left: `${b.box[0] * 100}%`, top: `${b.box[1] * 100}%`, width: `${b.box[2] * 100}%`, height: `${b.box[3] * 100}%` }} />
              ))}
            </div>
          );
        })}
    </ViewerBody>
  );
}

export function Docx({ file, quote, onFound }: { file: string; quote: string | null; onFound(found: boolean): void }) {
  const scroll = useRef<HTMLDivElement>(null);
  const sizer = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const styles = useRef<HTMLDivElement>(null);
  const { width, zoom, zoomTo } = usePaper(scroll, sizer);
  // The widest page's own width, which the zoom scales to the sheet's width; 0 until drawn.
  const [natural, setNatural] = useState(0);
  const [pages, setPages] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const toMark = useRef(false);
  const page = useCurrentPage(scroll, pages);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await fetch(fileUrl(file));
      if (!res.ok) throw new Error(`Erro ${res.status} ao baixar o arquivo.`);
      const blob = await res.blob();
      if (!live || !body.current || !styles.current) return;
      await renderAsync(blob, body.current, styles.current, {
        className: "docx",
        // Our own sheets: no grey wrapper, no shadows.
        inWrapper: false,
        breakPages: true,
        ignoreLastRenderedPageBreak: true,
        renderChanges: true,
        renderComments: true,
      });
      if (!live || !body.current) return;
      const sections = [...body.current.querySelectorAll<HTMLElement>(":scope > section.docx")];
      sections.forEach((s, i) => (s.dataset.page = String(i + 1)));
      // The comment's speech balloon is an emoji; ours is the app's icon.
      body.current.querySelectorAll(".docx-comment-ref").forEach((el) => (el.innerHTML = iconHtml("chat", 12)));
      if (quote) {
        const mark = markText(body.current, quote);
        onFound(!!mark);
        toMark.current = !!mark;
      }
      setPages(sections.length);
      setNatural(Math.max(1, ...sections.map((s) => s.offsetWidth)));
    })().catch((err) => live && setError(message(err)));
    return () => {
      live = false;
    };
  }, [file, quote]);

  // Once the pages are drawn at their zoom, the quote comes to the middle.
  useLayoutEffect(() => {
    if (natural && width && toMark.current) {
      toMark.current = false;
      showHit(scroll.current);
    }
  }, [natural, width]);

  return (
    <ViewerBody
      kind="paper"
      ref={scroll}
      bar={natural > 0 && <PaperBar page={page} total={pages} onPage={(n) => toPage(scroll.current, n)} zoom={zoom} onZoom={zoomTo} />}
      state={
        error ? (
          <ViewerState icon="alert" text="Não foi possível mostrar este documento" detail={error}>
            <a className="btn btn-white" href={fileUrl(file)} download>
              <Icon name="download" size={16} />
              Baixar o original
            </a>
          </ViewerState>
        ) : natural === 0 ? (
          <ViewerState icon="spinner" text="Carregando…" />
        ) : undefined
      }
    >
      <div ref={sizer} className="paper-fit" />
      <div ref={styles} hidden />
      <div ref={body} className="docx-pages" style={natural ? { zoom: width / natural } : undefined} />
    </ViewerBody>
  );
}
