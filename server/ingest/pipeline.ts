// Layer 1 → 2 → 3 for one document version: translate the original with its engine (once per
// hash), store the parts and the transcription, then rebuild the document's index. An email's
// attachments become child documents, each with its own job.
import { changed } from "../bus.ts";
import type { Sql } from "../db.ts";
import { addDocument } from "../library/ops.ts";
import { get, getText, keys, put } from "../s3.ts";
import { engineFor } from "./engines/index.ts";
import { deriveSections } from "./sections.ts";

export type Job = { id: number; version: number };

type VersionRow = { node: number; name: string; hash: string; ext: string; mime: string; current: boolean; createdBy: number | null };

export async function runJob(db: Sql, org: string, job: Job) {
  const [v] = await db<VersionRow[]>`
    select n.id as node, n.name, v.hash, v.ext, v.mime, n.current_version = v.id as current, v.created_by as "createdBy"
    from doc_version v join node n on n.id = v.node where v.id = ${job.version}`;
  if (!v) throw new Error("Versão não encontrada.");
  const progress = async (step: string, detail?: string) => {
    await db`update ingest_job set step = ${step}, detail = ${detail ?? null}, updated_at = now(), locked_at = now() where id = ${job.id}`;
    changed(org, "library");
  };

  const markdown = (await transcriptionOf(db, v.hash)) ?? (await translate(db, org, v, progress));

  if (v.current) {
    await progress("indexing", "Montando o índice");
    const sections = deriveSections(markdown, v.name);
    await db.begin(async (tx) => {
      await tx`delete from section where doc = ${v.node}`;
      for (const s of sections) {
        await tx`insert into section (doc, hash, ord, title_path, depth, title, text, pages, words)
          values (${v.node}, ${v.hash}, ${s.ord}, ${s.titlePath}, ${s.depth}, ${s.title}, ${s.text}, ${s.pages}, ${s.words})`;
      }
    });
  }
  await db`update ingest_job set state = 'done', step = 'done', detail = null, error = null, updated_at = now() where id = ${job.id}`;
  changed(org, "library");

  async function transcriptionOf(db: Sql, hash: string): Promise<string | null> {
    const [t] = await db<{ markdownKey: string }[]>`select markdown_key as "markdownKey" from transcription where hash = ${hash}`;
    return t ? await getText(t.markdownKey) : null;
  }
}

async function translate(db: Sql, org: string, v: VersionRow, progress: (step: string, detail?: string) => Promise<void>): Promise<string> {
  const engine = engineFor(v.ext, v.mime);
  if (!engine) throw new Error(`Formato não suportado: .${v.ext}`);
  const key = keys.file(org, `${v.hash}.${v.ext}`);
  await progress("reading");
  const bytes = await get(key);
  const out = await engine.translate({ org, bytes, name: v.name, ext: v.ext, mime: v.mime, hash: v.hash, key, progress });

  await progress("transcribing", "Gravando a transcrição");
  await Promise.all(out.parts.map((p) => put(keys.file(org, p.name), p.bytes, p.mime)));
  const markdown = `<facsimile><graphic url="files/${v.hash}.${v.ext}" mimeType="${v.mime}"/></facsimile>\n\n${out.markdown.trim()}\n`;
  const markdownKey = keys.transcription(org, v.hash);
  await put(markdownKey, markdown, "text/markdown; charset=utf-8");

  await db.begin(async (tx) => {
    await tx`delete from word where hash = ${v.hash}`;
    for (let i = 0; i < out.words.length; i += 1000) {
      const rows = out.words.slice(i, i + 1000).map((w) => ({ hash: v.hash, page: w.page, seq: w.seq, text: w.text, box: w.box }));
      await tx`insert into word ${tx(rows, "hash", "page", "seq", "text", "box")}`;
    }
    await tx`insert into transcription (hash, mime, markdown_key, pages, page_images, parts)
      values (${v.hash}, ${v.mime}, ${markdownKey}, ${out.pages}, ${out.pageImages}, ${out.parts.map((p) => p.name)})
      on conflict (hash) do update set markdown_key = excluded.markdown_key, pages = excluded.pages,
        page_images = excluded.page_images, parts = excluded.parts`;
  });

  for (const child of out.children) {
    await addDocument(db, org, v.createdBy, v.node, child.name, child.bytes, child.mime);
  }
  return markdown;
}
