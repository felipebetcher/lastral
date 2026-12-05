// An email as a mail client shows one: the subject as its title, the sender with the date, the
// recipients, the attachments as chips that open in the pane, then the body in the reading column,
// earlier messages quoted under a rule. The quote an evidence cites is marked wherever it lies.
import { Fragment, type ReactNode } from "react";
import type { View } from "./api.ts";
import type { PaneTarget } from "./context.tsx";
import { useApp } from "./context.tsx";
import { bytes, initials, when } from "./format.ts";
import { Marked } from "./frame.tsx";
import { Icon, iconOf } from "./icons.tsx";

// The view names its fields as the transcription does; people read them in pt-BR.
const LABELS: Record<string, string> = { To: "Para", Cc: "Cc" };

export function Email({ view, quote, onOpen, onFound }: { view: Extract<View, { kind: "email" }>; quote: string | null; onOpen(t: PaneTarget): void; onFound(found: boolean): void }) {
  const app = useApp();
  const field = (name: string) => view.headers.find((h) => h.name === name)?.value ?? "";
  const from = people(field("From"))[0];
  const date = Date.parse(field("Date"));
  return (
    <Marked quote={quote} onFound={onFound} className="email">
      <h1 className="email-subject">{field("Subject") || "(sem assunto)"}</h1>
      <div className="email-from">
        <span className="avatar">{initials(from?.name || from?.address || "?")}</span>
        <div className="email-who">
          <div className="email-line">
            <span className="email-sender">{from ? from.name || from.address : "(sem remetente)"}</span>
            {from?.name && from.address && <span className="email-address">{from.address}</span>}
            <span className="email-date">{Number.isNaN(date) ? field("Date") : when(new Date(date).toISOString())}</span>
          </div>
          {view.headers
            .filter((h) => LABELS[h.name] && h.value)
            .map((h) => (
              <div key={h.name} className="email-to">
                {LABELS[h.name]}{" "}
                {people(h.value).map((p, i) => (
                  <Fragment key={i}>
                    {i > 0 && ", "}
                    <span title={p.address}>{p.name || p.address}</span>
                  </Fragment>
                ))}
              </div>
            ))}
        </div>
      </div>
      {view.attachments.length > 0 && (
        <div className="email-attachments">
          {view.attachments.map((a) => {
            const size = app.nodes?.find((n) => n.id === a.id)?.version?.size;
            return (
              <button key={a.id} className="file-chip" onClick={() => onOpen({ kind: "node", id: a.id })} title={a.name}>
                <Icon name={iconOf({ kind: "document", name: a.name })} size={16} />
                <span className="file-chip-name">{a.name}</span>
                {size !== undefined && <span className="file-chip-size">{bytes(size)}</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="email-body">{blocks(view.body.split("\n"), 0)}</div>
    </Marked>
  );
}

type Person = { name: string; address: string };

/** "Name <a@b>, c@d" as people; what does not read as addresses stays one name. */
function people(value: string): Person[] {
  const found = [...value.matchAll(/\s*"?([^,<"]*?)"?\s*<([^>]+)>|([^\s,<>]+@[^\s,<>]+)/g)].map((m) => ({ name: (m[1] ?? "").trim(), address: (m[2] ?? m[3] ?? "").trim() }));
  return found.length ? found : value ? [{ name: value, address: "" }] : [];
}

/**
 * The body as the transcription keeps it (quoted lines start with `>`, one per level; a heading's `#`
 * escaped): runs of lines at one level are paragraphs, deeper runs a quote under a rule.
 */
function blocks(lines: string[], depth: number): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const level = levelOf(lines[i]!);
    let j = i;
    if (level > depth) {
      while (j < lines.length && levelOf(lines[j]!) > depth) j++;
      out.push(<blockquote key={i}>{blocks(lines.slice(i, j), depth + 1)}</blockquote>);
    } else {
      while (j < lines.length && levelOf(lines[j]!) <= depth) j++;
      const text = lines
        .slice(i, j)
        .map((l) => l.replace(/^(\s*>\s?)+/, "").replace(/^(\s*)\\#/, "$1#"))
        .join("\n")
        .replace(/^\n+|\n+$/g, "");
      if (text) out.push(<p key={i}>{text}</p>);
    }
    i = j;
  }
  return out;
}

function levelOf(line: string): number {
  return /^(\s*>\s?)*/.exec(line)![0].split(">").length - 1;
}
