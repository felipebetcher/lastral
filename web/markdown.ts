// Markdown as the agent and people write it (docs/design.md, section 10): markdown-it without HTML;
// `[[E101]]` as a citation numbered in the order the text cites (the first source cited is 1),
// `[[library/…]]` and `[[work/…]]` as links with the icon of what they open; review-table cells that
// start with **Conflito:** or **Lacuna:** tinted, and every table in its own horizontal scroll.
import MarkdownIt from "markdown-it";
import { baseName, workTitle } from "./format.ts";
import { iconHtml, iconOf } from "./icons.tsx";

export type Ref = { kind: "evidence" | "library" | "work"; target: string };

export function parseRef(raw: string): Ref | null {
  const s = raw.trim();
  if (/^E\d+$/.test(s)) return { kind: "evidence", target: s };
  if (s.startsWith("library/")) return { kind: "library", target: s.slice("library/".length) };
  if (s.startsWith("work/")) return { kind: "work", target: s.slice("work/".length) };
  return null;
}

/** What a chip says: the id of an evidence, the file (and the section's last title) of a document, a result's title. */
export function refLabel(ref: Ref): string {
  if (ref.kind === "evidence") return ref.target;
  if (ref.kind === "work") return workTitle(ref.target);
  const parts = ref.target.split("/");
  const file = parts.findIndex((p) => /\.[a-z0-9]{2,5}$/i.test(p));
  if (file < 0 || file === parts.length - 1) return baseName(ref.target);
  return `${parts[file]} › ${parts[parts.length - 1]}`;
}

const md = new MarkdownIt({ html: false, linkify: true, breaks: false });

md.inline.ruler.before("link", "glis_ref", (state, silent) => {
  const src = state.src.slice(state.pos);
  const m = /^\[\[([^\]\n]+)\]\]/.exec(src);
  if (!m) return false;
  const ref = parseRef(m[1]!);
  if (!ref) return false;
  if (!silent) {
    const token = state.push("glis_ref", "", 0);
    token.meta = ref;
  }
  state.pos += m[0].length;
  return true;
});

/** The numbers a text gives its citations: each evidence its place among those it cites, first come first. */
export type Cites = Map<string, number>;

md.renderer.rules.glis_ref = (tokens, idx, _options, env) => {
  const ref = tokens[idx]!.meta as Ref;
  const esc = md.utils.escapeHtml;
  if (ref.kind === "evidence") {
    // The numbers live in the render's env: one text numbers its citations once, in order.
    const cites = (env?.cites as Cites | undefined) ?? new Map<string, number>();
    if (env) env.cites = cites;
    if (!cites.has(ref.target)) cites.set(ref.target, cites.size + 1);
    return `<button type="button" class="cite" data-ref="${esc(ref.target)}" aria-label="Fonte ${cites.get(ref.target)}">${cites.get(ref.target)}</button>`;
  }
  const label = (ref.kind === "work" && (env?.workTitle as ((path: string) => string | null) | undefined)?.(ref.target)) || refLabel(ref);
  const file = ref.target.split("/").findLast((p) => /\.[a-z0-9]{2,5}$/i.test(p)) ?? "";
  const icon = ref.kind === "work" ? "table" : file ? iconOf({ kind: "document", name: file }) : "folder";
  return `<button type="button" class="mention" data-ref="${esc(`${ref.kind}/${ref.target}`)}" title="${esc(ref.target)}">${iconHtml(icon)}${esc(label)}</button>`;
};

md.renderer.rules.table_open = () => '<div class="table-scroll"><table class="md-table">';
md.renderer.rules.table_close = () => "</table></div>";
md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  tokens[idx]!.attrSet("target", "_blank");
  tokens[idx]!.attrSet("rel", "noreferrer");
  return self.renderToken(tokens, idx, options);
};

// A cell is a problem when its text opens with the bold prefix the agent writes.
md.core.ruler.push("glis_cells", (state) => {
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length - 1; i++) {
    const open = tokens[i]!;
    if (open.type !== "td_open") continue;
    // The inline parser may lead with an empty text token.
    const kids = (tokens[i + 1]!.children ?? []).filter((k) => !(k.type === "text" && k.content === ""));
    if (kids[0]?.type !== "strong_open") continue;
    const word = kids[1]?.content.trim() ?? "";
    if (/^Conflito:?$/i.test(word)) open.attrJoin("class", "cell-conflict");
    else if (/^Lacuna:?$/i.test(word)) open.attrJoin("class", "cell-gap");
  }
});

/** What a render may know: the numbers its citations take, and what the matter's work files are called. */
export type RenderEnv = { cites?: Cites; workTitle?: (path: string) => string | null };

export function renderMarkdown(text: string, env: RenderEnv = {}): string {
  return md.render(text, { ...env });
}

export function renderInline(text: string, env: RenderEnv = {}): string {
  return md.renderInline(text, { ...env });
}

/** The numbers `text` gives its citations, for parts of it rendered apart (a table's cells in a diff). */
export function citesOf(text: string): Cites {
  const cites: Cites = new Map();
  for (const m of text.matchAll(/\[\[(E\d+)\]\]/g)) if (!cites.has(m[1]!)) cites.set(m[1]!, cites.size + 1);
  return cites;
}
