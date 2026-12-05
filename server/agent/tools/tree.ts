// tree(path?, { depth }): an indented tree of the library (folders, documents, sections) or of the
// matter's work/ files, with word counts, so the agent can choose what to read.
import { addressOf, notIndexed, resolve, ROOT, subtree, words, type LibNode, type Library, type Section } from "../library.ts";
import { ToolError, type ToolContext } from "./context.ts";
import { workTree } from "./work.ts";

type Item = { label: string; meta: string; children: () => Promise<Item[]>; more: string | null };

export async function tree(c: ToolContext, path = ROOT, opts: { depth?: number } = {}): Promise<string> {
  const depth = Math.max(1, Math.min(opts.depth ?? 2, 8));
  const clean = path.trim().replace(/\/+$/, "") || ROOT;
  if (clean === "work" || clean.startsWith("work/")) return workTree(c, clean);
  const lib = await c.library();
  const r = resolve(lib, clean);
  if (!r) throw new ToolError(`${clean}: not found.`);
  c.scopes.add(r.kind === "root" ? ROOT : addressOf(r.node));
  let root: Item;
  if (r.kind === "root") root = { label: `${ROOT}/`, meta: await folderMeta(lib, null), children: () => nodeItems(lib, null), more: null };
  else if (r.kind === "folder") root = await nodeItem(lib, r.node);
  else {
    const sections = await lib.sections(r.node.id);
    if (!r.titlePath.length) root = await nodeItem(lib, r.node);
    else {
      const s = sections.find((x) => x.titlePath.join("/") === r.titlePath.join("/"));
      if (!s) throw new ToolError(`${clean}: not found.`);
      root = sectionItem(r.node, sections, s);
    }
  }
  const lines = [`${clean === ROOT ? root.label : clean}  ${root.meta}`];
  await render(root, "", depth, lines);
  return lines.join("\n");
}

async function render(item: Item, prefix: string, depth: number, lines: string[]) {
  const children = await item.children();
  for (const [i, child] of children.entries()) {
    const last = i === children.length - 1;
    const grand = depth > 1 ? await child.children() : [];
    const hidden = depth <= 1 && (await child.children()).length > 0;
    lines.push(`${prefix}${last ? "└── " : "├── "}${child.label}  ${child.meta}${hidden && child.more ? `  → ${child.more}` : ""}`);
    if (grand.length) await render(child, prefix + (last ? "    " : "│   "), depth - 1, lines);
  }
}

async function docStats(lib: Library, n: LibNode): Promise<{ words: number; pages: number }> {
  const sections = await lib.sections(n.id);
  return { words: sections.reduce((a, s) => a + s.words, 0), pages: Math.max(0, ...sections.flatMap((s) => s.pages)) };
}

async function folderMeta(lib: Library, id: number | null): Promise<string> {
  const docs = lib.nodes.filter((n) => n.kind === "document" && (id === null || isUnder(lib, n, id)));
  let total = 0;
  for (const d of docs) total += (await docStats(lib, d)).words;
  return `(${docs.length} document${docs.length === 1 ? "" : "s"} · ${words(total)})`;
}

function isUnder(lib: Library, n: LibNode, ancestor: number): boolean {
  for (let p = n.parent; p !== null; p = lib.byId.get(p)?.parent ?? null) if (p === ancestor) return true;
  return false;
}

async function nodeItems(lib: Library, parent: number | null): Promise<Item[]> {
  const kids = lib.children.get(parent) ?? [];
  // Folders first, then documents, each by name.
  const sorted = [...kids].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, "pt-BR") : a.kind === "folder" ? -1 : 1));
  return Promise.all(sorted.map((n) => nodeItem(lib, n)));
}

async function nodeItem(lib: Library, n: LibNode): Promise<Item> {
  const name = n.parent !== null && !lib.byId.has(n.parent) ? n.path : n.name;
  if (n.kind === "folder") {
    return { label: `${name}/`, meta: await folderMeta(lib, n.id), children: () => nodeItems(lib, n.id), more: `tree(${JSON.stringify(addressOf(n))})` };
  }
  const pending = notIndexed(n);
  const stats = await docStats(lib, n);
  const meta = pending ? `(${pending})` : `(${stats.pages ? `${stats.pages} page${stats.pages === 1 ? "" : "s"} · ` : ""}${words(stats.words)})`;
  return {
    label: name,
    meta,
    children: async () => {
      const sections = await lib.sections(n.id);
      const top = sections.filter((s) => s.depth === 1).map((s) => sectionItem(n, sections, s));
      // An email's attachments are documents under it.
      return [...top, ...(await nodeItems(lib, n.id))];
    },
    more: `tree(${JSON.stringify(addressOf(n))})`,
  };
}

function sectionItem(doc: LibNode, sections: Section[], s: Section): Item {
  const all = subtree(sections, s.titlePath);
  const total = all.reduce((a, x) => a + x.words, 0);
  return {
    label: s.title,
    meta: `(${words(total)})`,
    children: async () => all.filter((x) => x.depth === s.depth + 1).map((x) => sectionItem(doc, sections, x)),
    more: `tree(${JSON.stringify(addressOf(doc, s.titlePath))})`,
  };
}
