// Creates the demo organization of docs/design.md §11 with its people, folders and grants, and
// uploads the generated demo files (bun scripts/demo/generate.ts) through the same path as the API.
// `bun run seed --reset` drops the org first, to rehearse the demo from scratch.
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { createPerson } from "../server/auth.ts";
import { closeAll, dbOf, schemaOf, sql } from "../server/db.ts";
import { addDocument, createFolder } from "../server/library/ops.ts";
import { migrate, migrateOrg } from "../server/migrate.ts";

const ORG = "demo";
const PASSWORD = "demo2026";
const source = join(import.meta.dir, "..", "data", "demo", "library");

await migrate();
if (process.argv.includes("--reset")) {
  await sql().unsafe(`drop schema if exists ${schemaOf(ORG)} cascade`);
  await sql()`delete from public.session where org = ${ORG}`;
  await sql()`delete from public.login where org = ${ORG}`;
  await sql()`delete from public.org where slug = ${ORG}`;
}
await sql()`insert into public.org (slug, name) values (${ORG}, ${"Construtora Alfa – Jurídico"}) on conflict (slug) do nothing`;
await migrateOrg(ORG);
const db = dbOf(ORG);

const ana = await createPerson(ORG, { name: "Ana Souza", email: "ana@alfa.demo", password: PASSWORD });
const carla = await createPerson(ORG, { name: "Carla Dias", email: "carla@alfa.demo", password: PASSWORD });
const admin = await createPerson(ORG, { name: "Administração", email: "admin@alfa.demo", password: PASSWORD, isAdmin: true });

for (const folder of (await readdir(source, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
  const [existing] = await db<{ id: number }[]>`select id from node where path = ${folder} and archived_at is null`;
  const id = existing?.id ?? (await createFolder(db, ana.id, null, folder));
  // The admin account sees and manages the whole library through grants: being admin alone grants nothing.
  await db`insert into access (node, person, level, granted_by) values (${id}, ${admin.id}, 'manage', ${ana.id}) on conflict do nothing`;
  if (folder === "Cadastro") {
    await db`insert into access (node, person, level, granted_by) values (${id}, ${carla.id}, 'read', ${ana.id}) on conflict do nothing`;
  }
  for (const file of (await readdir(join(source, folder))).sort()) {
    const bytes = new Uint8Array(await Bun.file(join(source, folder, file)).arrayBuffer());
    await addDocument(db, ORG, ana.id, id, file.normalize("NFC"), bytes);
    console.log(`queued ${folder}/${file}`);
  }
}

console.log(`\nOrg "${ORG}" ready. Logins (password ${PASSWORD}): ana@alfa.demo, carla@alfa.demo, admin@alfa.demo`);
console.log("The server's input worker processes the queued files (bun dev).");
await closeAll();
