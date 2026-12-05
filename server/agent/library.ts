// The library as one person sees it, for the agent's tools: every node they can read, each
// document's current original and index sections. An address is `library/<node path>` for a folder
// or document, plus `/<title>/<subtitle>…` for a section (docs/design.md, section 5). Anything the
// person cannot read does not exist here.
import type { Sql } from "../db.ts";
import { visibleNodes, type Visible } from "../library/access.ts";

export type LibNode = Visible & {
  /** hash12 and extension of the current version's original, for documents. */
  hash: string | null;
  ext: string | null;
  ingest: { state: string; step: string } | null;
};

export type Section = {
  id: number;
  doc: number;
  hash: string;
  ord: number;
  titlePath: string[];
  depth: number;
  title: string;
  text: string;
  pages: number[];
  words: number;
};

export type Library = {
  nodes: LibNode[];
  byPath: Map<string, LibNode>;
  byId: Map<number, LibNode>;
  children: Map<number | null, LibNode[]>;
  sections(doc: number): Promise<Section[]>;
};

export const ROOT = "library";

export const addressOf = (node: { path: string }, titlePath: string[] = []) => [ROOT, node.path, ...titlePath].join("/");

export async function loadLibrary(db: Sql, person: number): Promise<Library> {
  const visible = await visibleNodes(db, person);
  const ids = visible.map((n) => n.id);
  const versions = ids.length
    ? await db<{ node: number; hash: string; ext: string; state: string | null; step: string | null }[]>`
        select n.id as node, v.hash, v.ext, j.state, j.step
        from node n join doc_version v on v.id = n.current_version
        left join lateral (select state, step from ingest_job where version = v.id order by id desc limit 1) j on true
        where n.id = any(${ids})`
    : [];
  const byNode = new Map(versions.map((v) => [v.node, v]));
  const nodes: LibNode[] = visible.map((n) => {
    const v = byNode.get(n.id);
    return { ...n, hash: v?.hash ?? null, ext: v?.ext ?? null, ingest: v?.state ? { state: v.state, step: v.step ?? "" } : null };
  });
  const byPath = new Map(nodes.map((n) => [n.path, n]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<number | null, LibNode[]>();
  for (const n of nodes) {
    // A node whose parent the person cannot read hangs from the root, under its full path.
    const parent = n.parent !== null && byId.has(n.parent) ? n.parent : null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(n);
  }
  const cache = new Map<number, Promise<Section[]>>();
  const sections = (doc: number) => {
    let had = cache.get(doc);
    if (!had) {
      const node = byId.get(doc);
      had = node?.hash
        ? db<Section[]>`
            select id, doc, hash, ord, title_path as "titlePath", depth, title, text, pages, words
            from section where doc = ${doc} and hash = ${node.hash} order by ord`.then((rows) => [...rows])
        : Promise.resolve([]);
      cache.set(doc, had);
    }
    return had;
  };
  return { nodes, byPath, byId, children, sections };
}

export type Resolved =
  | { kind: "root" }
  | { kind: "folder"; node: LibNode }
  | { kind: "document"; node: LibNode; titlePath: string[] };

/** What a library address names, or null when it names nothing the person can read. */
export function resolve(lib: Library, address: string): Resolved | null {
  const clean = address.trim().replace(/\/+$/, "");
  if (clean === ROOT) return { kind: "root" };
  if (!clean.startsWith(`${ROOT}/`)) return null;
  const parts = clean.slice(ROOT.length + 1).split("/");
  // The longest node path that is a prefix of the address; the rest is a section's title path.
  for (let k = parts.length; k > 0; k--) {
    const node = lib.byPath.get(parts.slice(0, k).join("/"));
    if (!node) continue;
    const rest = parts.slice(k);
    if (node.kind === "folder") return rest.length ? null : { kind: "folder", node };
    return { kind: "document", node, titlePath: rest };
  }
  return null;
}

/** The section a document address names, with its descendants, in document order. */
export function subtree(sections: Section[], titlePath: string[]): Section[] {
  return sections.filter((s) => titlePath.every((t, i) => s.titlePath[i] === t));
}

export const sameTitlePath = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

/** The scope a tool records for an address: the folder or document, without any section. */
export function scopeOf(r: Resolved): string {
  return r.kind === "root" ? ROOT : addressOf(r.node);
}

/** The documents under a resolved address (itself, for a document). */
export function documentsUnder(lib: Library, r: Resolved): LibNode[] {
  if (r.kind === "document") return [r.node];
  const prefix = r.kind === "root" ? "" : `${r.node.path}/`;
  return lib.nodes.filter((n) => n.kind === "document" && n.path.startsWith(prefix));
}

export const words = (n: number) => `${n.toLocaleString("pt-BR")} words`;

/** "(not indexed yet: reading)" for a document whose input pipeline has not finished. */
export function notIndexed(n: LibNode): string | null {
  if (n.kind !== "document") return null;
  if (!n.ingest || n.ingest.state === "done") return null;
  return n.ingest.state === "failed" ? `input failed at ${n.ingest.step}` : `not indexed yet: ${n.ingest.step}`;
}
