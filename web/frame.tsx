// What every viewer in a pane shares, whatever the file's kind: the line under the head, the quote
// it was opened at, the scrolling area with what floats at its foot (pages, zoom, sheets), the
// states before and instead of a document, and the evidence marked and scrolled to.
import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { Icon, type IconName } from "./icons.tsx";
import { norm, readable } from "./format.ts";

/** The line under the pane's head: where the document lies, when it changed, who brought it. */
export function ViewerMeta({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <div className="doc-meta" title={title}>
      {children}
    </div>
  );
}

/**
 * The quote an original was opened at, which stays above it; a click brings the marked passage back
 * into view, when the original marks it. `note` says where it lies, or that it was not found there.
 */
export function QuoteBar({ quote, note, showable }: { quote: string; note: string; showable: boolean }) {
  return (
    <div className="quote-bar">
      <button
        type="button"
        className="quote-bar-text"
        disabled={!showable}
        title={showable ? "Ir ao trecho" : undefined}
        // The viewer it marks comes right after it.
        onClick={(e) => showHit(e.currentTarget.parentElement!.nextElementSibling?.querySelector(".viewer-scroll") ?? null, true)}
      >
        <q className="marked">{readable(quote)}</q>
      </button>
      {note && <span className="meta">{note}</span>}
    </div>
  );
}

/**
 * The scrolling area of a viewer and what floats over its foot. `kind` sets the room the content
 * gets: a reading column, sheets of paper at the pane's width, or a grid that takes all of it.
 * `state` covers it while the document is not there to show (loading, failed).
 */
export function ViewerBody({ kind, bar, state, ref, children }: { kind: "read" | "paper" | "grid"; bar?: ReactNode; state?: ReactNode; ref?: Ref<HTMLDivElement>; children?: ReactNode }) {
  return (
    <div className="viewer">
      <div ref={ref} className={`viewer-scroll viewer-${kind}`}>
        {children}
      </div>
      {bar && !state && <div className="viewer-bar">{bar}</div>}
      {state}
    </div>
  );
}

/** What a viewer shows instead of a document: while it loads, when it cannot, when it is not the person's to read. */
export function ViewerState({ icon, text, detail, children }: { icon?: IconName | "spinner"; text: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="viewer-state" role={icon === "spinner" ? "status" : undefined}>
      {icon === "spinner" ? <span className="spinner" /> : icon && <Icon name={icon} size={20} />}
      <p className="viewer-state-text">{text}</p>
      {detail && <p className="viewer-state-detail">{detail}</p>}
      {children && <div className="viewer-state-actions">{children}</div>}
    </div>
  );
}

/** A viewer that is only a state. */
export function ViewerOnly(props: Parameters<typeof ViewerState>[0]) {
  return <ViewerBody kind="read" state={<ViewerState {...props} />} />;
}

/** The marked passage, wherever the kind drew it (a box on a page, a row, marked text). */
const HIT = ".hit";

/** Brings the first marked passage under `root` to the middle of its scrolling area. */
export function showHit(root: HTMLElement | null, smooth = false): boolean {
  const hit = root?.querySelector<HTMLElement>(HIT);
  hit?.scrollIntoView({ block: "center", inline: "nearest", behavior: smooth ? "smooth" : "auto" });
  return !!hit;
}

/** Text that wears the quote once drawn, scrolled to it; `onFound` says whether the quote was there. */
export function Marked({ quote, className, onFound, children }: { quote: string | null; className?: string; onFound?: (found: boolean) => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!quote || !ref.current) return;
    const mark = markText(ref.current, quote);
    mark?.scrollIntoView({ block: "center" });
    onFound?.(!!mark);
  }, [quote]);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

// Markdown punctuation the quote may carry and the rendered text does not.
const IGNORED = /[*_#|>`\\]/;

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
