// A spreadsheet as a grid, read the way Excel and Google Sheets show one: the header row and the row
// numbers stay in view while the grid scrolls both ways inside the pane, numbers and dates line up
// on the right, the sheets are tabs in the floating bar, and the row an evidence quotes is marked.
import { useEffect, useMemo, useRef, useState } from "react";
import type { View } from "./api.ts";
import { showHit, ViewerBody, ViewerState } from "./frame.tsx";
import { norm } from "./format.ts";

/** Rows drawn at a time: a long sheet grows on request instead of building every row at once. */
const STEP = 500;

export function Sheet({ view, quote, onFound }: { view: Extract<View, { kind: "sheet" }>; quote: string | null; onFound(found: boolean): void }) {
  const hits = useMemo(() => view.sheets.map((s) => (quote ? s.rows.findIndex((r, i) => i > 0 && rowMatches(r, quote)) : -1)), [view, quote]);
  const [tab, setTab] = useState(() => Math.max(0, hits.findIndex((h) => h > 0)));
  const sheet = view.sheets[tab];
  const hit = hits[tab] ?? -1;
  const [shown, setShown] = useState(STEP);
  const scroll = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (quote) onFound(hits.some((h) => h > 0));
  }, [hits]);
  useEffect(() => {
    setShown(Math.max(STEP, hit + 50));
    // The new sheet starts at its top, or at the row the quote is in.
    requestAnimationFrame(() => showHit(scroll.current) || scroll.current?.scrollTo(0, 0));
  }, [tab]);

  const head = sheet?.rows[0] ?? [];
  const body = sheet?.rows.slice(1) ?? [];
  const right = useMemo(() => head.map((_, c) => numericColumn(body, c)), [sheet]);

  return (
    <ViewerBody
      kind="grid"
      ref={scroll}
      state={!sheet || sheet.rows.length === 0 ? <ViewerState icon="sheet" text="Planilha vazia" /> : undefined}
      bar={
        view.sheets.length > 1 && (
          <div className="viewer-bar-tabs" role="tablist">
            {view.sheets.map((s, i) => (
              <button key={s.name} role="tab" className="btn btn-sm" aria-selected={i === tab} onClick={() => setTab(i)}>
                {s.name}
              </button>
            ))}
          </div>
        )
      }
    >
      {sheet && sheet.rows.length > 0 && (
        <table className="grid">
          <thead>
            <tr>
              <th className="grid-n" />
              {head.map((c, i) => (
                <th key={i} className={right[i] ? "num" : undefined}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.slice(0, shown).map((r, i) => (
              <tr key={i} className={i + 1 === hit ? "hit" : undefined}>
                <th className="grid-n">{i + 2}</th>
                {r.map((c, j) => (
                  <td key={j} className={right[j] ? "num" : undefined}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {body.length > shown && (
        <button className="btn btn-white grid-more" onClick={() => setShown((n) => n + STEP)}>
          Mostrar mais {Math.min(STEP, body.length - shown)} linhas
        </button>
      )}
    </ViewerBody>
  );
}

// A number as people write one (1.234,56 · R$ 10 · -3 · 12% · (450)) or a date (31/03/2027).
const NUMBER = /^[-+(]?\s*(?:R\$|US\$|\$|€)?\s*[-+]?\d[\d.,\s]*%?\)?$/;
const DATE = /^\d{1,2}\/\d{1,2}\/\d{2,4}$/;

/** A column lines up on the right when most of its filled cells are numbers or dates, as a spreadsheet aligns them. */
function numericColumn(rows: string[][], c: number): boolean {
  let filled = 0;
  let numeric = 0;
  for (const r of rows) {
    const v = r[c]?.trim();
    if (!v) continue;
    filled++;
    if (NUMBER.test(v) || DATE.test(v)) numeric++;
  }
  return filled > 0 && numeric / filled >= 0.8;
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
