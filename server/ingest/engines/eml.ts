// EML: each header field its own block, then the body with quoted replies as `>`; attachments become
// child documents (docs/design.md, sections 3 and 4).
import PostalMime, { type Address, type Attachment, type Email } from "postal-mime";
import { mimeOf, type Child, type Engine } from "../engine.ts";

export const emlEngine: Engine = {
  name: "eml",
  accepts: (ext) => ext === "eml",
  async translate({ bytes }) {
    const email = await PostalMime.parse(bytes);
    const view = toView(email);
    const blocks = [
      ...view.headers.map((h) => `${h.name}: ${escapeLine(h.value)}`),
      ...view.attachments.map((name) => `Attachment: ${escapeLine(name)}`),
    ];
    if (view.body) blocks.push(view.body);
    const children: Child[] = files(email).map(({ name, attachment }) => ({ name, bytes: content(attachment), mime: attachment.mimeType }));
    return { markdown: blocks.join("\n\n"), parts: [], words: [], pageImages: [], pages: null, children };
  },
};

/** The email as the viewer shows it (View kind "email"). */
export async function emailView(bytes: Uint8Array): Promise<{ headers: { name: string; value: string }[]; body: string; attachments: string[] }> {
  return toView(await PostalMime.parse(bytes));
}

function toView(email: Email) {
  const headers = [
    { name: "From", value: addresses(email.from ? [email.from] : []) },
    { name: "To", value: addresses(email.to ?? []) },
    { name: "Cc", value: addresses(email.cc ?? []) },
    { name: "Date", value: email.headers.find((h) => h.key === "date")?.value.trim() ?? "" },
    { name: "Subject", value: email.subject ?? "" },
  ].filter((h) => h.name !== "Cc" || h.value);
  const text = email.text ?? (email.html ? htmlToText(email.html) : "");
  return { headers, body: body(text), attachments: files(email).map((f) => f.name) };
}

// Inline parts the HTML body references by Content-ID (signature logos) are part of the body, not
// files the sender attached.
function files(email: Email): { name: string; attachment: Attachment }[] {
  return email.attachments
    .filter((a) => !a.related)
    .map((attachment, i) => ({ name: attachment.filename?.trim() || `anexo-${i + 1}${extFor(attachment.mimeType)}`, attachment }));
}

function extFor(mime: string): string {
  const known = ["pdf", "docx", "xlsx", "csv", "eml", "png", "jpg", "txt"].find((ext) => mimeOf(ext) === mime);
  return known ? `.${known}` : "";
}

function content(a: Attachment): Uint8Array {
  if (typeof a.content === "string") return a.encoding === "base64" ? Uint8Array.from(atob(a.content), (c) => c.charCodeAt(0)) : new TextEncoder().encode(a.content);
  return a.content instanceof Uint8Array ? a.content : new Uint8Array(a.content);
}

function addresses(list: Address[]): string {
  const one = (a: { name: string; address?: string }) => (a.name && a.address ? `${a.name} <${a.address}>` : a.address || a.name);
  return list.map((a) => (a.group ? `${a.name}: ${a.group.map(one).join(", ")};` : one(a))).join(", ");
}

// Plain text body → Markdown: quoted lines normalized to `> `, a blank line wherever the quote depth
// changes (so a reply never runs lazily into the quote), and at most one blank line between paragraphs.
function body(text: string): string {
  const out: string[] = [];
  const blank = (s: string | undefined) => s === undefined || /^>*$/.test(s);
  let depth = 0;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const m = /^((?:[ \t]?>)+)[ \t]?(.*)$/.exec(raw);
    const level = m ? m[1]!.split(">").length - 1 : 0;
    const line = (m ? m[2]! : raw).trimEnd();
    if (!line) {
      if (!blank(out.at(-1))) out.push(">".repeat(level));
      continue;
    }
    if (level !== depth && !blank(out.at(-1))) out.push(">".repeat(Math.min(level, depth)));
    depth = level;
    out.push("> ".repeat(level) + escapeLine(line));
  }
  while (out.length && blank(out.at(-1))) out.pop();
  return out.join("\n");
}

// A body line that would read as a heading would make a section of the index; it is text here.
function escapeLine(line: string): string {
  return line.replace(/^(\s*)#/, "$1\\#");
}

function htmlToText(html: string): string {
  const entities: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  let text = html
    .replace(/<(head|style|script)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s+/g, " ")
    .replace(/<blockquote\b[^>]*>/gi, "\n\u0002\n")
    .replace(/<\/blockquote>/gi, "\n\u0003\n")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/?(p|div|ul|ol|table|tr|h[1-6]|hr)\b[^>]*>/gi, "\n\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (entities[e.toLowerCase()] ?? m),
    );
  // Turn the blockquote markers into `>` prefixes on the lines between them.
  let depth = 0;
  text = text
    .split("\n")
    .flatMap((line) => {
      if (line.trim() === "\u0002") return depth++, [];
      if (line.trim() === "\u0003") return (depth = Math.max(0, depth - 1)), [];
      return [">".repeat(depth) + (depth ? " " : "") + line.trim()];
    })
    .join("\n");
  return text;
}
