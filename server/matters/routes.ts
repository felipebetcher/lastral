// Matters: the conversation, the agent's turns, work files and results (docs/design.md, sections 7 and 9).
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { deliver } from "../agent/turn.ts";
import type { MatterEvent, MatterItem } from "../api-types.ts";
import type { AppEnv } from "../context.ts";
import { dbOf } from "../db.ts";
import { visibleNodes } from "../library/access.ts";
import { emit, subscribe, watched } from "./events.ts";
import { addMessage, matterFor, matterItem, matterState } from "./state.ts";
import { saveVersion, workFiles, workVersions, WorkError } from "./work.ts";

const defaultTitle = "Novo assunto";
const heartbeatMs = 15_000;

export const matters = new Hono<AppEnv>()
  .get("/", async (c) => {
    const db = c.get("db");
    const person = c.get("person").id;
    const rows = await db<{ id: number; title: string; owner: number; updatedAt: Date }[]>`
      select id, title, owner, updated_at as "updatedAt" from matter
      where owner = ${person} or exists (select 1 from matter_share s where s.matter = matter.id and s.person = ${person})
      order by updated_at desc`;
    const items: MatterItem[] = rows.map((m) => matterItem(c.get("org"), m));
    return c.json({ matters: items });
  })
  .post("/", async (c) => {
    const body = await c.req.json<{ title?: string }>().catch(() => ({}) as { title?: string });
    const title = body.title?.trim() || defaultTitle;
    const [m] = await c.get("db")<{ id: number; title: string; owner: number; updatedAt: Date }[]>`
      insert into matter (title, owner) values (${title}, ${c.get("person").id}) returning id, title, owner, updated_at as "updatedAt"`;
    return c.json(matterItem(c.get("org"), m!));
  })
  .get("/:id", async (c) => {
    const m = await matterFor(c.get("db"), c.get("person").id, Number(c.req.param("id")));
    if (!m) return c.json({ error: "Assunto não encontrado." }, 404);
    return c.json(await matterState(c.get("db"), c.get("org"), c.get("person").id, m));
  })
  .post("/:id/messages", async (c) => {
    const db = c.get("db");
    const person = c.get("person");
    const m = await matterFor(db, person.id, Number(c.req.param("id")));
    if (!m) return c.json({ error: "Assunto não encontrado." }, 404);
    const { text } = await c.req.json<{ text?: string }>().catch(() => ({ text: "" }));
    if (!text?.trim()) return c.json({ error: "Escreva uma mensagem." }, 400);
    const message = await addMessage(db, { matter: m.id, role: "person", text: text.trim(), author: person.id, turn: null });
    await emit(db, c.get("org"), m.id, { kind: "message", message });
    if (m.title === defaultTitle) {
      const title = text.trim().replace(/\s+/g, " ").slice(0, 80);
      await db`update matter set title = ${title} where id = ${m.id} and title = ${defaultTitle}`;
    }
    deliver({ org: c.get("org"), matter: m.id, task: null }, person.id, { text: m.owner === person.id ? text.trim() : `Message from ${person.name}:\n\n${text.trim()}` });
    return c.json({ message });
  })
  .get("/:id/events", async (c) => {
    const db = c.get("db");
    const org = c.get("org");
    const m = await matterFor(db, c.get("person").id, Number(c.req.param("id")));
    if (!m) return c.json({ error: "Assunto não encontrado." }, 404);
    const after = Number(c.req.header("Last-Event-ID") ?? c.req.query("after") ?? 0) || 0;
    return streamSSE(c, async (stream) => {
      // Live events wait in a queue until the stored ones before them are sent.
      const queue: { seq: number | null; event: MatterEvent }[] = [];
      let wake: (() => void) | null = null;
      const off = subscribe(org, m.id, (seq, event) => {
        queue.push({ seq, event });
        wake?.();
      });
      stream.onAbort(off);
      // What was sent from the store; a live event at or below it is a duplicate.
      let last = 0;
      const stored = await db<{ seq: number; data: MatterEvent }[]>`
        select seq, data from matter_event where matter = ${m.id} and seq > ${after} order by seq`;
      for (const e of stored) {
        await stream.writeSSE({ id: String(e.seq), data: JSON.stringify(e.data) });
        last = e.seq;
      }
      const beat = setInterval(() => void stream.write(": ping\n\n").catch(() => {}), heartbeatMs);
      try {
        while (!stream.aborted) {
          if (!queue.length) await new Promise<void>((r) => (wake = r));
          wake = null;
          for (const { seq, event } of queue.splice(0)) {
            if (seq !== null && seq <= last) continue;
            if (seq !== null) last = seq;
            await stream.writeSSE(seq === null ? { data: JSON.stringify(event) } : { id: String(seq), data: JSON.stringify(event) });
          }
        }
      } finally {
        clearInterval(beat);
        off();
      }
    });
  })
  .get("/:id/files/:fileId/versions", async (c) => {
    const db = c.get("db");
    const m = await matterFor(db, c.get("person").id, Number(c.req.param("id")));
    const fileId = Number(c.req.param("fileId"));
    const [f] = m && Number.isInteger(fileId) ? await db`select id from work_file where id = ${fileId} and matter = ${m.id}` : [];
    if (!f) return c.json({ error: "Arquivo não encontrado." }, 404);
    return c.json({ versions: await workVersions(db, fileId) });
  })
  .put("/:id/files/:fileId", async (c) => {
    const db = c.get("db");
    const person = c.get("person").id;
    const m = await matterFor(db, person, Number(c.req.param("id")));
    const fileId = Number(c.req.param("fileId"));
    const [f] = m && Number.isInteger(fileId) ? await db<{ path: string }[]>`select path from work_file where id = ${fileId} and matter = ${m.id}` : [];
    if (!m || !f) return c.json({ error: "Arquivo não encontrado." }, 404);
    const body = await c.req.json<{ content?: string; rev?: number }>().catch(() => ({}) as { content?: string; rev?: number });
    if (typeof body.content !== "string" || typeof body.rev !== "number") return c.json({ error: "Envie o conteúdo e a revisão que você editou." }, 400);
    try {
      await saveVersion(db, { matter: m.id, path: f.path, content: body.content, rev: body.rev, author: { kind: "person", person }, turn: null, task: null, summary: null, scopes: [], seenSeq: 0 });
    } catch (e) {
      if (e instanceof WorkError) return c.json({ error: "O arquivo mudou desde que você abriu. Recarregue e edite de novo." }, 409);
      throw e;
    }
    const [file] = await workFiles(db, m.id, person, fileId);
    if (file) await emit(db, c.get("org"), m.id, { kind: "file", file });
    const [version] = await workVersions(db, fileId);
    return c.json(version);
  })
  .post("/:id/share", async (c) => {
    const db = c.get("db");
    const me = c.get("person").id;
    const m = await matterFor(db, me, Number(c.req.param("id")));
    if (!m) return c.json({ error: "Assunto não encontrado." }, 404);
    if (m.owner !== me) return c.json({ error: "Só quem criou o assunto pode compartilhá-lo." }, 403);
    const { person } = await c.req.json<{ person?: number }>().catch(() => ({}) as { person?: number });
    const [to] = typeof person === "number" ? await db<{ id: number }[]>`select id from person where id = ${person}` : [];
    if (!to) return c.json({ error: "Pessoa não encontrada." }, 404);
    // Whoever receives a matter must be able to read every document read in it.
    const sources = await db<{ doc: number; path: string }[]>`
      select s.doc, n.path from matter_source s join node n on n.id = s.doc where s.matter = ${m.id} order by n.path`;
    const readable = new Set((await visibleNodes(db, to.id)).map((n) => n.id));
    const missing = sources.filter((s) => !readable.has(s.doc)).map((s) => `library/${s.path}`);
    if (missing.length) return c.json({ error: "A pessoa não tem acesso a todos os documentos lidos neste assunto.", missing }, 409);
    if (to.id !== m.owner) await db`insert into matter_share (matter, person) values (${m.id}, ${to.id}) on conflict do nothing`;
    return c.json({ ok: true });
  });

// While someone watches a matter, a library change that makes one of its files stale reaches the
// screen as a `file` event (seen as the matter's owner sees the library).
const lastSeq = new Map<string, number>();
const staleSent = new Map<string, string>();
setInterval(async () => {
  for (const [org, ids] of watched()) {
    try {
      const db = dbOf(org);
      const seq = (await db<{ seq: number }[]>`select coalesce(max(seq), 0)::bigint as seq from library_change`)[0]!.seq;
      if (lastSeq.get(org) === seq) continue;
      lastSeq.set(org, seq);
      for (const id of ids) {
        const [m] = await db<{ owner: number }[]>`select owner from matter where id = ${id}`;
        if (!m) continue;
        for (const file of await workFiles(db, id, m.owner)) {
          const key = `${org}:${file.id}`;
          const state = `${file.rev}:${file.stale?.reason ?? ""}`;
          if (!file.stale || staleSent.get(key) === state) continue;
          staleSent.set(key, state);
          await emit(db, org, id, { kind: "file", file });
        }
      }
    } catch (e) {
      console.error("stale watch failed", e);
    }
  }
}, 5000).unref();
