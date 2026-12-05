// People of the organization, for admins.
import { Hono } from "hono";
import type { Person } from "./api-types.ts";
import { createPerson, forgetSessions } from "./auth.ts";
import { changed } from "./bus.ts";
import type { AppEnv } from "./context.ts";
import { sql } from "./db.ts";

export const admin = new Hono<AppEnv>()
  .get("/people", async (c) => {
    const people = await c.get("db")<Person[]>`select id, name, email, is_admin as "isAdmin" from person order by name`;
    return c.json({ people });
  })
  .post("/people", async (c) => {
    const body = await c.req.json<{ name: string; email: string; password: string; isAdmin?: boolean }>();
    if (!body.name?.trim() || !body.email?.trim() || !body.password) return c.json({ error: "Nome, e-mail e senha são obrigatórios." }, 400);
    return c.json(await createPerson(c.get("org"), body));
  })
  .patch("/people/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const body = await c.req.json<{ name?: string; password?: string; isAdmin?: boolean }>();
    const db = c.get("db");
    const [person] = await db<Person[]>`
      update person set name = coalesce(${body.name ?? null}, name), is_admin = coalesce(${body.isAdmin ?? null}, is_admin)
      where id = ${id} returning id, name, email, is_admin as "isAdmin"`;
    if (!person) return c.json({ error: "Pessoa não encontrada." }, 404);
    forgetSessions(c.get("org"), id);
    changed(c.get("org"), "me");
    if (body.password) {
      await sql()`update public.login set password_hash = ${await Bun.password.hash(body.password)} where email = ${person.email}`;
    }
    return c.json(person);
  });
