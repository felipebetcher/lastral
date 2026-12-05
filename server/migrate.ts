// Creates or updates the shared tables and every organization's schema. Idempotent: run at startup.
import { dbOf, schemaOf, sql } from "./db.ts";

const publicSql = await Bun.file(new URL("./public.sql", import.meta.url)).text();
const orgSql = await Bun.file(new URL("./schema.sql", import.meta.url)).text();

export async function migrate() {
  await sql().unsafe(publicSql);
  const orgs = await sql()<{ slug: string }[]>`select slug from public.org`;
  for (const { slug } of orgs) await migrateOrg(slug);
}

export async function migrateOrg(org: string) {
  await sql().unsafe(`create schema if not exists ${schemaOf(org)}`);
  await dbOf(org).unsafe(orgSql);
}
