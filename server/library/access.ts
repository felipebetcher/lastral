// Who may do what in the library. A grant on a folder or document applies to everything below it,
// and grants only add up: the effective level is the highest one on the node or any ancestor.
// Being admin grants nothing here (ethical walls): admins manage people and grants only.
import type { Level } from "../api-types.ts";
import type { Sql } from "../db.ts";

const rank: Record<Level, number> = { read: 1, edit: 2, manage: 3 };

export function atLeast(level: Level | undefined, needed: Level): boolean {
  return !!level && rank[level] >= rank[needed];
}

function higher(a: Level | undefined, b: Level | undefined): Level | undefined {
  if (!a) return b;
  if (!b) return a;
  return rank[a] >= rank[b] ? a : b;
}

export type Visible = {
  id: number;
  parent: number | null;
  name: string;
  kind: "folder" | "document";
  path: string;
  level: Level;
};

/**
 * Every live node the person can at least read, with their effective level, in path order.
 * The library of a hackathon org is small, so this reads the whole tree once per call.
 */
export async function visibleNodes(db: Sql, person: number): Promise<Visible[]> {
  const nodes = await db<{ id: number; parent: number | null; name: string; kind: "folder" | "document"; path: string; granted: Level | null }[]>`
    select n.id, n.parent, n.name, n.kind, n.path, a.level as granted
    from node n left join access a on a.node = n.id and a.person = ${person}
    where n.archived_at is null order by n.path`;
  const granted = new Map(nodes.filter((n) => n.granted).map((n) => [n.id, n.granted!]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const memo = new Map<number, Level | undefined>();
  const levelOf = (id: number): Level | undefined => {
    if (memo.has(id)) return memo.get(id);
    const node = byId.get(id);
    const level = node ? higher(granted.get(id), node.parent ? levelOf(node.parent) : undefined) : undefined;
    memo.set(id, level);
    return level;
  };
  const out: Visible[] = [];
  for (const { granted: _, ...n } of nodes) {
    const level = levelOf(n.id);
    if (level) out.push({ ...n, level });
  }
  return out;
}

/** The person's effective level on one node, or null when they cannot read it. */
export async function levelOn(db: Sql, person: number, node: number): Promise<Level | null> {
  const rows = await db<{ level: Level }[]>`
    with recursive up as (
      select id, parent from node where id = ${node} and archived_at is null
      union all
      select n.id, n.parent from node n join up on n.id = up.parent
    )
    select a.level from up join access a on a.node = up.id and a.person = ${person}`;
  let best: Level | undefined;
  for (const r of rows) best = higher(best, r.level);
  return best ?? null;
}
