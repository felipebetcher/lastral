// Layer 3: splits a transcription into index sections by its ATX headings (docs/design.md, section 5).

export type IndexSection = {
  titlePath: string[];
  title: string;
  depth: number;
  ord: number;
  text: string;
  pages: number[];
  words: number;
};

type Line = { text: string; heading: { level: number; title: string } | null; code: boolean };

export function deriveSections(transcription: string, docName: string): IndexSection[] {
  const lines = classify(transcription.replace(/\r\n?/g, "\n").split("\n"));
  const headings = lines.filter((l) => l.heading);
  const absorbed = headings.length > 0 && headings[0]!.heading!.level === 1 && headings.filter((l) => l.heading!.level === 1).length === 1 ? headings[0] : null;

  // Group the lines into chunks: the document node, then one chunk per (non-absorbed) heading.
  const chunks: { heading: Line["heading"]; lines: Line[] }[] = [{ heading: null, lines: [] }];
  for (const line of lines) {
    if (line.heading && line !== absorbed) chunks.push({ heading: line.heading, lines: [] });
    // The absorbed title stays in the document node's text, so the document's own title is searchable.
    else chunks.at(-1)!.lines.push(line);
  }

  const sections: IndexSection[] = [];
  const stack: { level: number; path: string[] }[] = [];
  const siblings = new Map<string, Map<string, number>>();
  let page: number | null = null;

  for (const [ord, chunk] of chunks.entries()) {
    let titlePath: string[] = [];
    let title = docName;
    if (chunk.heading) {
      const { level } = chunk.heading;
      while (stack.length && stack.at(-1)!.level >= level) stack.pop();
      const parent = stack.at(-1)?.path ?? [];
      const seen = siblings.get(parent.join("\0")) ?? new Map<string, number>();
      siblings.set(parent.join("\0"), seen);
      const n = (seen.get(chunk.heading.title) ?? 0) + 1;
      seen.set(chunk.heading.title, n);
      title = n > 1 ? `${chunk.heading.title} (${n})` : chunk.heading.title;
      titlePath = [...parent, title];
      stack.push({ level, path: titlePath });
    }

    const pages = new Set<number>(page === null ? [] : [page]);
    const kept: string[] = [];
    for (const line of chunk.lines) {
      const pb = /^\s*<pb\b[^>]*\bn="(\d+)"/.exec(line.text);
      if (pb) {
        page = Number(pb[1]);
        pages.add(page);
      }
      const text = line.code ? line.text : unescape(line.text.replace(/<fw\b[^>]*>[\s\S]*?<\/fw>/g, ""));
      // A line that held only running headers/footers disappears instead of leaving a blank.
      if (text.trim() === "" && line.text.trim() !== "") continue;
      kept.push(text);
    }
    const text = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    sections.push({
      titlePath,
      title,
      depth: titlePath.length,
      ord,
      text,
      pages: [...pages].sort((a, b) => a - b),
      words: countWords(text),
    });
  }
  return sections;
}

/** Whitespace word count of a text with its tags removed. */
export function countWords(text: string): number {
  return text.replace(/<[^>]*>/g, " ").split(/\s+/).filter(Boolean).length;
}

// Marks ATX headings, skipping fenced code and HTML blocks, where `#` lines are not headings.
function classify(raw: string[]): Line[] {
  const out: Line[] = [];
  let fence: { char: string; size: number } | null = null;
  let html: RegExp | "blank" | null = null;
  let paragraph = false;
  for (const text of raw) {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(text);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.size) fence = null;
      out.push({ text, heading: null, code: true });
      continue;
    }
    if (html) {
      if (html === "blank" ? text.trim() === "" : html.test(text)) html = null;
      out.push({ text, heading: null, code: false });
      paragraph = false;
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    if (open && !(open[1]![0] === "`" && open[2]!.includes("`"))) {
      fence = { char: open[1]![0]!, size: open[1]!.length };
      out.push({ text, heading: null, code: true });
      paragraph = false;
      continue;
    }
    const heading = atx(text);
    if (heading) {
      out.push({ text, heading, code: false });
      paragraph = false;
      continue;
    }
    const end = htmlStart(text, paragraph);
    if (end) {
      // Blocks of types 1-5 may close on their opening line.
      if (end === "blank" || !end.test(text.replace(/^\s*<[!?]?/, ""))) html = end;
      out.push({ text, heading: null, code: false });
      paragraph = false;
      continue;
    }
    paragraph = text.trim() !== "";
    out.push({ text, heading: null, code: false });
  }
  return out;
}

function atx(text: string): Line["heading"] {
  const m = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/.exec(text);
  if (!m) return null;
  const content = (m[2] ?? "").replace(/(^|[ \t]+)#+$/, "").trim();
  const title = cleanTitle(content);
  return title ? { level: m[1]!.length, title } : null;
}

// CommonMark HTML block starts (types 1 to 7); returns what ends the block.
const blockTags =
  "address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul";
function htmlStart(text: string, paragraph: boolean): RegExp | "blank" | null {
  if (/^ {4}/.test(text)) return null;
  const t = text.trimStart();
  if (!t.startsWith("<")) return null;
  if (/^<(pre|script|style|textarea)(\s|>|$)/i.test(t)) return /<\/(pre|script|style|textarea)>/i;
  if (t.startsWith("<!--")) return /-->/;
  if (t.startsWith("<?")) return /\?>/;
  if (/^<![A-Za-z]/.test(t)) return />/;
  if (t.startsWith("<![CDATA[")) return /\]\]>/;
  if (new RegExp(`^</?(${blockTags})(\\s|/?>|$)`, "i").test(t)) return "blank";
  const attr = `\\s+[A-Za-z_:][\\w.:-]*(?:\\s*=\\s*(?:[^\\s"'=<>\`]+|'[^']*'|"[^"]*"))?`;
  const tag = new RegExp(`^(?:<[A-Za-z][A-Za-z0-9-]*(?:${attr})*\\s*/?>|</[A-Za-z][A-Za-z0-9-]*\\s*>)\\s*$`);
  return !paragraph && tag.test(t) ? "blank" : null;
}

function cleanTitle(raw: string): string {
  return unescape(
    raw
      .replace(/<[^>]*>/g, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(`+)(.+?)\1/g, "$2")
      .replace(/(\*\*|__)(.+?)\1/g, "$2")
      .replace(/(?<![\\\w])([*_])(?=\S)(.+?)(?<=\S)\1(?!\w)/g, "$2")
      .replace(/~~(.+?)~~/g, "$1"),
  )
    .replace(/\//g, "∕")
    .replace(/\s+/g, " ")
    .trim();
}

/** Undoes Markdown backslash escapes (`\_` → `_`). */
function unescape(text: string): string {
  return text.replace(/\\([!-\/:-@\[-`{-~])/g, "$1");
}
