// grep's answer: a pruned tree (docs/search-notes.pt.md, section 6). Only the paths from the root to
// the sections with hits appear, with counts per level; lines are numbered relative to their
// section; ★ marks a title hit; linear branches become one line. When everything does not fit the
// budget, the branches with the most hits collapse first into their count and the exact call that
// expands them.

export type Hit = {
  /** Path segments under library/: folders, the document, then the section's title path. */
  segments: string[];
  /** Number of segments that name nodes (folders and documents); the rest are titles. */
  nodeDepth: number;
  ord: number;
  words: number;
  titleHit: boolean;
  lines: { n: number; text: string }[];
};

type Node = {
  label: string;
  address: string;
  ord: number;
  inDocument: boolean;
  children: Node[];
  hit: Hit | null;
  total: number;
  sections: number;
  collapsed: boolean;
  linesCollapsed: boolean;
  /** Children beyond this many are summarized in one line. */
  shown: number;
};

const snippetMax = 180;

/** `scope`: the address searched; `call(address)`: the grep call that expands a branch. */
export function formatGrep(hits: Hit[], o: { call: (address: string) => string; scope: string; budget?: number }): string {
  const budget = o.budget ?? 80;
  const root = build(hits, o.scope);
  const render = () => {
    const out = [`${root.address}  (${count(root.total, "hit")} in ${count(root.sections, "section")})`];
    renderChildren(root, "", out, o.call);
    return out;
  };
  let out = render();
  // 1. Line lists, most hits first.
  for (const n of all(root).filter((x) => x.hit && x.hit.lines.length > 1).sort((a, b) => b.hit!.lines.length - a.hit!.lines.length)) {
    if (out.length <= budget) break;
    n.linesCollapsed = true;
    out = render();
  }
  // 2. Branches, the deepest with the most hits first.
  while (out.length > budget) {
    const open = all(root).filter((x) => x !== root && !x.collapsed && x.children.length && x.children.every((c) => c.collapsed || !c.children.length));
    const pick = open.sort((a, b) => b.total - a.total)[0];
    if (!pick) break;
    pick.collapsed = true;
    out = render();
  }
  // 3. Long sibling lists: the ones with fewest hits are summarized.
  while (out.length > budget) {
    const wide = all(root).filter((x) => !x.collapsed && Math.min(x.shown, x.children.length) > 3).sort((a, b) => b.children.length - a.children.length)[0];
    if (!wide) break;
    wide.shown = Math.max(3, Math.min(wide.shown, wide.children.length) - Math.max(1, out.length - budget));
    out = render();
  }
  return out.join("\n");
}

function build(hits: Hit[], scope: string): Node {
  const root = node("library", "library", 0, false);
  for (const h of hits) {
    let at = root;
    h.segments.forEach((seg, i) => {
      let next = at.children.find((c) => c.label === seg);
      if (!next) {
        next = node(seg, `${at.address}/${seg}`, i === h.segments.length - 1 ? h.ord : Infinity, i >= h.nodeDepth);
        at.children.push(next);
      }
      at = next;
    });
    at.hit = h;
  }
  const sum = (n: Node) => {
    for (const c of n.children) sum(c);
    n.total = (n.hit ? Math.max(n.hit.lines.length, n.hit.titleHit ? 1 : 0) : 0) + n.children.reduce((a, c) => a + c.total, 0);
    n.sections = (n.hit ? 1 : 0) + n.children.reduce((a, c) => a + c.sections, 0);
    // Inside a document, document order; elsewhere, the most hits first.
    n.children.sort((a, b) => (a.inDocument && b.inDocument ? a.ord - b.ord : a.inDocument !== b.inDocument ? (a.inDocument ? -1 : 1) : b.total - a.total || a.label.localeCompare(b.label, "pt-BR")));
  };
  sum(root);
  // The scope itself is the root: descend to it, then merge linear chains below.
  let top = root;
  for (const seg of scope.split("/").slice(1)) {
    const next = top.children.find((c) => c.label === seg);
    // A scope with hits of its own stays a child, so its lines show.
    if (!next || next.hit) break;
    top = next;
  }
  merge(top);
  return top;
}

function node(label: string, address: string, ord: number, inDocument: boolean): Node {
  return { label, address, ord, inDocument, children: [], hit: null, total: 0, sections: 0, collapsed: false, linesCollapsed: false, shown: Infinity };
}

/** A node without hits of its own and one child becomes one line with it: "Contrato A/Cláusula 9". */
function merge(n: Node) {
  n.children = n.children.map((c) => {
    let m = c;
    while (!m.hit && m.children.length === 1) {
      const only = m.children[0]!;
      m = { ...only, label: `${m.label}/${only.label}` };
    }
    merge(m);
    return m;
  });
}

function all(n: Node): Node[] {
  return [n, ...n.children.flatMap(all)];
}

function renderChildren(n: Node, prefix: string, out: string[], call: (address: string) => string) {
  const shown = n.children.slice(0, n.shown);
  const rest = n.children.slice(shown.length);
  shown.forEach((c, i) => {
    const last = i === shown.length - 1 && !rest.length;
    const star = c.hit?.titleHit ? " ★" : "";
    const meta = c.hit && !c.children.length ? `(${c.total} · ${c.hit.words.toLocaleString("pt-BR")} words)` : `(${c.total})`;
    const more = c.collapsed ? `  → ${call(c.address)}` : "";
    out.push(`${prefix}${last ? "└── " : "├── "}${c.label}${star}  ${meta}${more}`);
    if (c.collapsed) return;
    const inner = prefix + (last ? "    " : "│   ");
    if (c.hit?.lines.length) {
      if (c.linesCollapsed) out.push(`${inner}   … ${c.hit.lines.length} lines → ${call(c.address)}`);
      else for (const l of c.hit.lines) out.push(`${inner}${String(l.n).padStart(5)}: ${l.text}`);
    }
    renderChildren(c, inner, out, call);
  });
  if (rest.length) {
    const hits = rest.reduce((a, c) => a + c.total, 0);
    out.push(`${prefix}└── … ${rest.length} more with ${count(hits, "hit")} → ${call(n.address)} with a narrower \`in\``);
  }
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A line cut around its first match, so long paragraphs stay short. */
export function snippet(line: string, re: RegExp): string {
  const text = line.trim();
  if (text.length <= snippetMax) return text;
  const m = new RegExp(re.source, re.flags.replace("g", "")).exec(text);
  const at = m?.index ?? 0;
  const from = Math.max(0, at - 70);
  const to = Math.min(text.length, from + snippetMax);
  return `${from > 0 ? "…" : ""}${text.slice(from, to)}${to < text.length ? "…" : ""}`;
}
