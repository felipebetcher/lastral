// What changed between two versions of a work file: review tables compared cell by cell (rows
// matched by their first cell), the rest word by word.
import { diffWords } from "diff";
import { Fragment, useMemo } from "react";
import { norm } from "./format.ts";
import { CitesContext, Markdown } from "./Markdown.tsx";
import { citesOf } from "./markdown.ts";

type Table = { head: string[]; rows: string[][] };
type Part = { kind: "text"; text: string } | { kind: "table"; table: Table };

const isRow = (line: string) => line.trim().startsWith("|");
const isRule = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

function cells(line: string): string[] {
  const parts = line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/);
  return parts.map((c) => c.trim());
}

/** The text split into GFM tables and what lies between them. */
export function parts(md: string): Part[] {
  const lines = md.split("\n");
  const out: Part[] = [];
  let text: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (isRow(lines[i]!) && i + 1 < lines.length && isRule(lines[i + 1]!)) {
      if (text.length) out.push({ kind: "text", text: text.join("\n") });
      text = [];
      const head = cells(lines[i]!);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isRow(lines[i]!)) rows.push(cells(lines[i++]!));
      i--;
      out.push({ kind: "table", table: { head, rows } });
    } else text.push(lines[i]!);
  }
  if (text.length) out.push({ kind: "text", text: text.join("\n") });
  return out;
}

/** The differences, citations numbered as the newer version numbers them. */
export function DiffView({ before, after }: { before: string; after: string }) {
  const cites = useMemo(() => citesOf(after), [after]);
  return (
    <CitesContext.Provider value={cites}>
      <Changes before={before} after={after} />
    </CitesContext.Provider>
  );
}

function Changes({ before, after }: { before: string; after: string }) {
  const a = parts(before);
  const b = parts(after);
  const tablesA = a.filter((p) => p.kind === "table");
  const tablesB = b.filter((p) => p.kind === "table");
  // Tables compare by cell only when both versions have the same tables; otherwise all by word.
  if (tablesA.length === 0 || tablesA.length !== tablesB.length) return <Words before={before} after={after} />;
  let t = 0;
  const textsA = a.filter((p) => p.kind === "text").map((p) => p.text);
  let x = 0;
  return (
    <div className="diff">
      {b.map((p, i) => {
        if (p.kind === "table") {
          const old = tablesA[t++] as Extract<Part, { kind: "table" }>;
          return <TableDiff key={i} before={old.table} after={p.table} />;
        }
        return <Words key={i} before={textsA[x++] ?? ""} after={p.text} />;
      })}
    </div>
  );
}

function Words({ before, after }: { before: string; after: string }) {
  // What did not change reads as the result does; only changed text shows its words marked.
  if (before.trim() === after.trim()) return after.trim() ? <Markdown text={after} className="diff-same" /> : null;
  const changes = diffWords(before, after);
  return (
    <div className="diff-text">
      {changes.map((c, i) => (c.added ? <ins key={i}>{c.value}</ins> : c.removed ? <del key={i}>{c.value}</del> : <Fragment key={i}>{c.value}</Fragment>))}
    </div>
  );
}

function TableDiff({ before, after }: { before: Table; after: Table }) {
  const key = (row: string[]) => norm(row[0] ?? "");
  const old = new Map(before.rows.map((r) => [key(r), r]));
  const seen = new Set<string>();
  const rows = after.rows.map((r) => {
    const k = key(r);
    seen.add(k);
    return { row: r, was: old.get(k) ?? null };
  });
  const removed = before.rows.filter((r) => !seen.has(key(r)));
  let changed = 0;
  for (const { row, was } of rows) if (was) changed += row.filter((c, i) => norm(c) !== norm(was[i] ?? "")).length;
  const added = rows.filter((r) => !r.was).length;
  const summary = [changed && `${changed} ${changed === 1 ? "célula alterada" : "células alteradas"}`, added && `${added} ${added === 1 ? "linha nova" : "linhas novas"}`, removed.length && `${removed.length} ${removed.length === 1 ? "linha removida" : "linhas removidas"}`].filter(Boolean);
  return (
    <div className="diff-table">
      <p className="meta">{summary.length ? summary.join(", ") : "Tabela sem alterações"}</p>
      <div className="table-scroll">
        <table className="md-table">
          <thead>
            <tr>
              {after.head.map((h, i) => (
                <th key={i}>
                  <Markdown text={h} inline />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ row, was }, i) => (
              <tr key={i} className={was ? "" : "row-added"}>
                {row.map((c, j) => {
                  const prev = was?.[j] ?? null;
                  const diff = was !== null && norm(c) !== norm(prev ?? "");
                  return (
                    <td key={j} className={`${cellTone(c)}${diff ? " cell-changed" : ""}`}>
                      <Markdown text={c} inline />
                      {diff && prev && (
                        <div className="cell-was">
                          <del>
                            <Markdown text={prev} inline />
                          </del>
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {removed.map((r, i) => (
              <tr key={`r${i}`} className="row-removed">
                {r.map((c, j) => (
                  <td key={j}>
                    <del>
                      <Markdown text={c} inline />
                    </del>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function cellTone(cell: string): string {
  if (/^\*\*Conflito:?\*\*/i.test(cell)) return "cell-conflict";
  if (/^\*\*Lacuna:?\*\*/i.test(cell)) return "cell-gap";
  return "";
}
