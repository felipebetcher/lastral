// Email and password for the accounts the seed creates, and a session cookie. No sign-up and no
// password reset: this is a hackathon deployment.
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { Person } from "./api-types.ts";
import type { AppEnv } from "./context.ts";
import { dbOf, sql } from "./db.ts";
import { env } from "./env.ts";

const COOKIE = "lastral_session";
const DAYS = 14;

export async function personOf(org: string, id: number): Promise<Person | null> {
  const [row] = await dbOf(org)<Person[]>`select id, name, email, is_admin as "isAdmin" from person where id = ${id}`;
  return row ?? null;
}

// Every request checks its session; the database is a round trip away, so a checked session is
// kept here for a short while. Logging out, or an admin changing the person, drops it at once.
const SESSION_TTL_MS = 60_000;
const sessions = new Map<string, { org: string; person: Person; until: number }>();

async function sessionOf(token: string): Promise<{ org: string; person: Person } | null> {
  const cached = sessions.get(token);
  if (cached && cached.until > Date.now()) return cached;
  sessions.delete(token);
  const [session] = await sql()<{ org: string; person: number }[]>`
    select org, person from public.session where token = ${token} and expires_at > now()`;
  const person = session && (await personOf(session.org, session.person));
  if (!session || !person) return null;
  sessions.set(token, { org: session.org, person, until: Date.now() + SESSION_TTL_MS });
  return { org: session.org, person };
}

/** Drops the kept sessions of a person whose name or role changed. */
export function forgetSessions(org: string, person: number) {
  for (const [token, s] of sessions) if (s.org === org && s.person.id === person) sessions.delete(token);
}

export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, COOKIE);
  if (!token) return c.json({ error: "Entre para continuar." }, 401);
  const session = await sessionOf(token);
  if (!session) return c.json({ error: "Sessão expirada. Entre de novo." }, 401);
  c.set("org", session.org);
  c.set("person", session.person);
  c.set("db", dbOf(session.org));
  await next();
});

const orgs = new Map<string, { slug: string; name: string }>();

export async function orgOf(slug: string): Promise<{ slug: string; name: string } | undefined> {
  const had = orgs.get(slug);
  if (had) return had;
  const [org] = await sql()<{ slug: string; name: string }[]>`select slug, name from public.org where slug = ${slug}`;
  if (org) orgs.set(slug, org);
  return org;
}

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get("person").isAdmin) return c.json({ error: "Só administradores." }, 403);
  await next();
});

export const auth = new Hono<AppEnv>()
  .post("/login", async (c) => {
    const { email, password } = await c.req.json<{ email?: string; password?: string }>();
    const [login] = await sql()<{ org: string; person: number; passwordHash: string }[]>`
      select org, person, password_hash as "passwordHash" from public.login where email = ${String(email ?? "").trim().toLowerCase()}`;
    if (!login || !(await Bun.password.verify(String(password ?? ""), login.passwordHash))) {
      return c.json({ error: "E-mail ou senha incorretos." }, 401);
    }
    const token = crypto.randomUUID() + crypto.randomUUID();
    await sql()`insert into public.session (token, org, person, expires_at)
      values (${token}, ${login.org}, ${login.person}, now() + ${`${DAYS} days`}::interval)`;
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Lax", secure: env.production, path: "/", maxAge: DAYS * 86400 });
    const [person, org] = await Promise.all([personOf(login.org, login.person), orgOf(login.org)]);
    return c.json({ person, org });
  })
  .post("/logout", async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) {
      sessions.delete(token);
      await sql()`delete from public.session where token = ${token}`;
    }
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  })
  .get("/me", requireSession, async (c) => c.json({ person: c.get("person"), org: await orgOf(c.get("org")) }));

/** Creates a person and their login (used by the seed and by admins). */
export async function createPerson(org: string, p: { name: string; email: string; password: string; isAdmin?: boolean }): Promise<Person> {
  const email = p.email.trim().toLowerCase();
  const [person] = await dbOf(org)<Person[]>`
    insert into person (name, email, is_admin) values (${p.name}, ${email}, ${p.isAdmin ?? false})
    on conflict (email) do update set name = excluded.name, is_admin = excluded.is_admin
    returning id, name, email, is_admin as "isAdmin"`;
  const hash = await Bun.password.hash(p.password);
  await sql()`insert into public.login (email, org, person, password_hash) values (${email}, ${org}, ${person!.id}, ${hash})
    on conflict (email) do update set org = excluded.org, person = excluded.person, password_hash = excluded.password_hash`;
  return person!;
}
