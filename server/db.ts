// Postgres. The shared tables live in `public`; each organization has its own schema `org_<slug>`,
// and `dbOf(org)` returns a client whose search_path is that schema, so queries never name it.
import postgres from "postgres";
import { env } from "./env.ts";

export type Sql = postgres.Sql<{ bigint: number }>;

// int8 columns (every id) come back as numbers: our ids stay far below 2^53.
const options = {
  ssl: "require" as const,
  max: 8,
  onnotice: () => {},
  types: {
    bigint: { to: 20, from: [20], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
  },
};

let shared: Sql | undefined;
const perOrg = new Map<string, Sql>();

/** The client for the shared tables (`public.org`, `public.login`, `public.session`). */
export function sql(): Sql {
  return (shared ??= postgres(env.databaseUrl, options) as Sql);
}

export function schemaOf(org: string): string {
  if (!/^[a-z0-9-]+$/.test(org)) throw new Error(`"${org}" is not an organization slug`);
  return `org_${org.replaceAll("-", "_")}`;
}

/** The client for one organization's tables. */
export function dbOf(org: string): Sql {
  const had = perOrg.get(org);
  if (had) return had;
  const db = postgres(env.databaseUrl, { ...options, connection: { search_path: `${schemaOf(org)}, public` } }) as Sql;
  perOrg.set(org, db);
  return db;
}

export async function closeAll() {
  await Promise.all([shared?.end(), ...[...perOrg.values()].map((db) => db.end())]);
  shared = undefined;
  perOrg.clear();
}
