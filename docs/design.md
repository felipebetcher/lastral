# LASTRAL: design

A legal platform where people bring documents into a library and ask an agent to search and review
them, with every finding tied to a verified quote of the original. Built for the BLIS II hackathon
(track 1: contracts and amendments, renewal rule and notice period per supplier, with the quote that
supports each finding). This file is the contract every part of the code follows. Where
`docs/search-notes.pt.md` (older notes) disagrees with this file, this file wins.

## 1. Words

| Name | What it is | UI (pt-BR) |
|---|---|---|
| org | A tenant. Same code for every org: only data tells them apart. One Postgres schema `org_<slug>` and one S3 prefix `orgs/<slug>/` | Organização |
| library | The folders and documents people bring (layer 1). Agent path root `library/` | Base de conhecimento |
| transcription | The internal, invisible 1:1 Markdown translation of one original file (layer 2) | (never shown) |
| section | A node of the search index, derived from a transcription (layer 3) | Seção |
| matter | A conversation with its own workspace, results and tasks | Consulta |
| work file | A Markdown file in a matter's workspace. Agent path root `work/` | Arquivo de trabalho |
| result | A work file some message mentions | Resultado |
| agent | The research assistant that works in a matter; its prompt holds what it serves, the order of its priorities and the lines it never crosses | Astor |
| task | A subagent running inside a matter, with its own folder `work/tasks/T<n> <title>/` | Tarefa |
| evidence | A quote verified to exist literally in a section, id `E<n>` | Evidência / Fonte |

**Language rule.** Everything internal is English: code, identifiers, tables, routes, notation
elements, agent paths (`library/`, `work/`, `files/`, `work/tasks/`, `brief.md`, `report.md`) and the
agent's system prompt. Content stays in its own language (folder and file names people choose,
transcribed text). What people read is in the org's language, pt-BR: UI labels, figure descriptions
(`<figDesc>`), the agent's messages and results, and the cell prefixes `**Conflito:**` and
`**Lacuna:**` in review tables.

## 2. Storage

- **S3**, one bucket (`BUCKET`):
  - `orgs/<org>/files/<hash12>.<ext>`: originals and every part extracted from them (single-page
    PDFs, page renders, crops). `hash12` is the first 12 hex chars of the sha256 of the bytes. The
    agent and the API address these as `files/<hash12>.<ext>`.
  - `orgs/<org>/transcriptions/<hash12>.md`: the transcription of the original whose hash is `hash12`.
- **Postgres** (`DATABASE_URL`): schema `public` holds `org`, `login`, `session`; schema `org_<slug>`
  holds everything else (see `server/schema.sql`). `server/db.ts` gives a client per org whose
  `search_path` is the org's schema, so queries never name the schema.

## 3. Layer 1: the library

- Folders and documents form a tree (`node`). A document has versions (`doc_version`), each pointing
  at an original by `hash12`. People change the library only in input mode: upload (a file named as
  one already in its folder becomes its new version), rename, move, archive. Every change appends to
  `library_change`.
- An email's attachments are documents whose parent is the email document:
  `library/E-mails/Re Renovação contrato 014.eml/Minuta 2º aditivo 014.docx`.
- A person adds memory or a correction by adding a document (a note, a memo) to the library.
  Nothing else interprets or links documents at input time.

## 4. Layer 2: the transcription

A faithful 1:1 translation of the original into CommonMark/GFM plus TEI P5 elements written as
inline HTML. Input only translates: no summaries, no links, no extracted identifiers. The only model
call at input describes figure crops. Nobody edits a transcription; it is regenerated when its
original changes.

**First line, always:**
```md
<facsimile><graphic url="files/9f2c1ab07e44.pdf" mimeType="application/pdf"/></facsimile>
```

**Elements:**

| Notation | Meaning |
|---|---|
| `<pb n="7" facs="files/<hash12>.pdf"/>` | Page break before page 7. `facs` is that page alone, as a one-page PDF (for a scanned image: the image itself) |
| `<fw type="header\|footer\|pageNum">…</fw>` | Running header, footer, page number |
| `<figure type="signature\|initials\|seal\|logo\|chart\|photo\|other" facs="files/<hash12>.png"><figDesc>…</figDesc></figure>` | A crop of a non-text region. `figDesc` in pt-BR |
| `<stamp type="notarial\|received\|other" facs="files/<hash12>.png">text</stamp>` | A stamp with the text read inside it |
| `<table facs="files/<hash12>.png">…</table>` | A table from a scan or PDF, as an HTML table (`tr`/`th`/`td`), with its crop. DOCX and XLSX tables are GFM tables |
| `<unclear cert="low">…</unclear>` | Text read with low confidence |
| `<gap reason="illegible\|redacted"/>` | Text that could not be read |
| `<hi rend="handwritten">…</hi>` | Handwritten text |
| `<add resp="…" when="…">…</add>`, `<del resp="…" when="…">…</del>` | DOCX tracked insertions and deletions (`when` is ISO 8601) |
| `<seg xml:id="c1">…</seg>` + `<note type="comment" target="#c1" resp="…" when="…">…</note>` | A DOCX comment on a span |
| `<note place="bottom" n="1">…</note>` | A footnote |
| `☒` / `☐` | Checked / unchecked box |
| `\_\_\_\_` | A blank field to fill in (escaped underscores) |

**Layout rules:** one block per line; a blank line before and after every HTML block element; `#`
for the document title, `##` and below for sections as the original shows them.

**Per format:**
- **PDF and images:** Textract LAYOUT/TABLES/SIGNATURES. `LAYOUT_TITLE` → `#`,
  `LAYOUT_SECTION_HEADER` → `##`, `LAYOUT_HEADER`/`LAYOUT_FOOTER`/`LAYOUT_PAGE_NUMBER` → `<fw>`,
  `LAYOUT_TABLE` → `<table facs>`, `LAYOUT_FIGURE` → `<figure>` (or `<stamp>` when the crop is a
  stamp), `SIGNATURE` → `<figure type="signature">`, low-confidence words → `<unclear>`,
  `HANDWRITING` → `<hi rend="handwritten">`. A `<pb>` before every page.
- **DOCX:** headings from paragraph styles, tracked changes, comments, footnotes, GFM tables,
  checkboxes, embedded images as `<figure>`. No `<pb>`.
- **XLSX/CSV:** `# <sheet name>` then a GFM table of the displayed (formatted) cell values.
- **EML:** each header field its own block (`From:`, `To:`, `Cc:`, `Date:`, `Subject:`,
  `Attachment:`), then the body; quoted replies as `>`. Attachments become child documents with
  their own transcription.
- **Markdown notes:** the text as written.

Example (scanned contract, abridged):
```md
<facsimile><graphic url="files/9f2c1ab07e44.pdf" mimeType="application/pdf"/></facsimile>

<pb n="1" facs="files/a1b2c3d4e5f6.pdf"/>

<figure type="logo" facs="files/3e4f5a6b7c8d.png"><figDesc>logotipo "Construtora Alfa"</figDesc></figure>

# CONTRATO DE LOCAÇÃO DE EQUIPAMENTOS Nº 014/2024

Pelo presente instrumento particular, de um lado **CONSTRUTORA ALFA LTDA.**, …

## CLÁUSULA PRIMEIRA – DO OBJETO

1.1. Locação dos equipamentos descritos no Anexo I, …

<pb n="4" facs="files/b2c3d4e5f6a7.pdf"/>

<fw type="header">Contrato nº 014/2024 – fls. 4</fw>

## CLÁUSULA NONA – DA VIGÊNCIA E RENOVAÇÃO

9.1. O presente contrato vigorará por 12 (doze) meses a contar de 01/04/2024, renovando-se automaticamente por iguais períodos, salvo manifestação em contrário de qualquer das partes com antecedência mínima de 30 (trinta) dias do término da vigência.

<pb n="7" facs="files/c3d4e5f6a7b8.pdf"/>

<figure type="signature" facs="files/7c1e5a90d2b3.png"><figDesc>assinatura manuscrita</figDesc></figure>

**FORNECEDOR B LOCAÇÕES LTDA.** – João <unclear cert="low">Pereira</unclear>, Sócio-administrador

<stamp type="notarial" facs="files/b04e9c2f1a77.png">2º TABELIÃO DE NOTAS DE SÃO PAULO – Reconheço por semelhança as firmas de MARIA FERNANDES e JOÃO PEREIRA. 26/03/2024.</stamp>
```

**Positions.** For PDFs and images, every word Textract reads is stored in `word` with its page and
box (normalized 0..1: left, top, width, height). Citations are located with these words (section 7).

## 5. Layer 3: the index

Derived mechanically from the transcription by `server/ingest/sections.ts`:
- Split by ATX headings into sections, nested by level.
- If the document has exactly one `#` heading and it is the first heading, it is absorbed: its text
  belongs to the document node and its subheadings become the top-level sections.
- Duplicate sibling titles get ` (2)`, ` (3)`… ; a `/` in a title becomes `∕` (U+2215); inline
  Markdown is stripped from titles.
- `<fw>` elements are removed. `<pb>` lines stay. The facsimile line stays at the top of the
  document node's text.
- Markdown backslash escapes are undone (`\_` → `_`).
- Each section records the pages it spans (the page in effect where it starts plus every `<pb>`
  inside it) and its word count.

The document node itself is a section with an empty title path: the text before the first heading.

**Addresses.** `library/<folder path>/<file name>/<section title>/<subsection title>`; the file name
keeps its extension. E.g. `library/Contratos/Contrato 014-2024 Fornecedor B.pdf/CLÁUSULA NONA – DA VIGÊNCIA E RENOVAÇÃO`.

## 6. Input pipeline

`POST /api/library/upload` stores the original in S3, creates the node and version, logs the change
and enqueues an `ingest_job`. A worker inside the server takes jobs with
`select … for update skip locked`, so a restart resumes them. Steps, shown in the library with a
status pill: `received` → `reading` (Textract, with page progress) → `crops` → `figures` →
`transcribing` → `indexing` → `done`, or `failed` with the step and the reason, and a retry button.

**Engine interface** (`server/ingest/engine.ts`): one engine per format, each a pure translation
from bytes to `Translation` (Markdown body without the facsimile line, the parts to store, the
words, the page renders and the child documents). The pipeline adds the facsimile line, stores the
parts and the transcription, inserts words, derives sections, and ingests children.

## 7. The agent

- **Model:** Claude Opus 5.5 on Bedrock through the Mantle endpoint (`AnthropicBedrockMantle` from
  `@anthropic-ai/bedrock-sdk`, model `anthropic.claude-opus-5-5`), adaptive thinking (always on),
  streaming, prompt caching. Effort: lead agent `high`, tasks `medium`, figure descriptions `low`.
  The API history of every agent is stored raw and only ever appended to (Opus 5.5 requires
  thinking blocks to come back unchanged).
- **Code Mode:** one tool, `run_code`, running TypeScript (transpiled with `oxc-transform`) in a
  QuickJS VM. One VM per matter
  (and one per task), persistent across turns: variables survive.
- **Acting as the person:** every tool sees only what the person who asked can read. What they
  cannot read answers "not found", in the tools and in suggestions.

**Tools** (all async, available as globals in `run_code`):

```ts
tree(path?: string, opts?: { depth?: number }): string
// tree("library", { depth: 3 }): an indented tree with word counts per node.

read(target: string, opts?: { deep?: boolean; lines?: [number, number]; sheet?: string; limit?: number; offset?: number })
// A section or document: its text plus the list of children with word counts; `deep` returns the
// whole subtree as one text; long text is cut with the exact call to continue.
// "work/<path>.md": the file's content and its `rev`.
// "files/<hash12>.png|jpg|webp": the image itself (the model sees it).
// "files/<hash12>.pdf": the page as a PDF document block (the model sees it).
// "files/<hash12>.xlsx", { sheet, limit, offset }: typed rows of a sheet.

grep(pattern: RegExp | string, opts?: { in?: string | string[]; titles?: boolean }): string
// A pruned tree, budgeted: paths from the root to the sections with hits, counts per level,
// lines numbered relative to the section, ★ on title hits, collapsed branches carry the exact
// call to expand them. Candidates come from the pg_trgm index, lines from the JS RegExp.

cite(path: string, quote: string): string
// Verifies `quote` exists literally in the section (whitespace-insensitive) and returns "E<n>".
// Same section and quote → the same id. Never fabricates: a miss is an error with the closest line.

write(path: string, content: string, opts?: { rev?: number }): { path: string; rev: number }
edit(path: string, change: { old: string; new: string }): { path: string; rev: number }
// Markdown only, only under work/ (a task: only under its own folder). Writing over an existing
// file needs the `rev` last read; `edit` needs `old` to occur exactly once.

task.start({ title, brief, scope?, effort? }): Promise<{ id: string; folder: string }>
task.wait(ids?: string[]): Promise<Report[]>   // Report: { id, status, summary, files, evidence }
task.send(id: string, message: string): Promise<void>
task.cancel(id: string): Promise<void>
```

- **Mentions** in messages and work files: `[[E101]]` for evidence, `[[library/…]]` and
  `[[work/…]]` for nodes and files. A message that mentions something that does not exist goes back
  to the agent as an error before it is shown.
- **Results:** a work file becomes a result when a message mentions it. Every write is a new
  version. The agent's final text of a turn is its message: short, pointing at results.
- **Turn header:** each turn appends (never edits) a block with the `work/` tree, the results and
  their versions, the library changes since the last turn and the tasks' states. Only the agent
  writes work files: a person asks for a change in the conversation.
- **Tasks:** depth 1. `task.start` creates `work/tasks/T<n> <title>/brief.md`; the task runs in the
  background with the same tools minus `task.*`, writes only in its folder and ends by writing
  `report.md`. At most 8 running per matter. If the lead is idle when a task ends, the task's end
  starts a lead turn with a notice.
- **Stale results:** each result version stores the library scopes the turn consulted and the last
  `library_change.seq` it saw. A later change under any of those scopes marks it stale ("entrou
  2º Aditivo … em Aditivos"). "Atualizar" sends the agent a message to update it.
- **Review tables** are Markdown tables in a result: one row per document, cells cite `[[E…]]`,
  problems start with `**Conflito:**` or `**Lacuna:**`.

## 8. Permissions

- Grants per folder or document, per person: `read` < `edit` < `manage`. They apply to everything
  below and only add up. Effective level = the highest grant on the node or any ancestor.
- The admin manages people and grants but reads nothing by being admin.
- A matter is private to its owner. It records every document read in it (`matter_source`).
  Sharing a matter or a result requires the recipient to read all of them; otherwise the platform
  refuses and lists what is missing. A citation the viewer cannot read shows "Fonte fora do seu
  acesso".

## 9. HTTP API

JSON unless noted. Auth is a `lastral_session` cookie. Errors: `{ error: string }` with 4xx/5xx; 404
for anything the person cannot read. Ids are numbers. Timestamps are ISO strings.

```
POST /api/login                    { email, password } → { person, org }   (sets cookie)
POST /api/logout
GET  /api/me                       → { person: Person, org: { slug, name } }
GET  /api/health                   → { db: true, s3: true }
GET  /api/live                     SSE of LiveEvent: the person's view (see below)

GET  /api/library                  → { nodes: LibraryNode[] }   every node the person can read, flat
POST /api/library/folders          { parent: id|null, name } → LibraryNode
POST /api/library/upload           multipart: parent (id|""), file (one or more) → { nodes: LibraryNode[] }
PATCH /api/library/nodes/:id       { name?, parent? } → LibraryNode
POST /api/library/nodes/:id/archive → { ok: true }
POST /api/library/nodes/:id/retry  → LibraryNode                              (re-run a failed job)
GET  /api/library/nodes/:id/access → { grants: Grant[], people: Person[] }    (manage only)
PUT  /api/library/nodes/:id/access { person, level: "read"|"edit"|"manage"|null } → { grants }
GET  /api/library/nodes/:id/view   → View                                     (for the viewer)
GET  /api/files/:name              → the bytes of files/<name> (only if it belongs to a readable document)

GET  /api/matters                  → { matters: MatterItem[] }
POST /api/matters                  { title? } → MatterItem
GET  /api/matters/:id              → MatterState
POST /api/matters/:id/messages     { text } → { message: Message }   (starts a turn)
GET  /api/matters/:id/events       SSE; `id:` is the matter event seq; resumes from Last-Event-ID
GET  /api/matters/:id/files/:fileId/versions → { versions: WorkVersion[] }
POST /api/matters/:id/share        { person } → { ok } | 409 { error, missing: string[] }
DELETE /api/matters/:id            → { ok }   (owner only; the matter is archived, not erased)
GET  /api/evidence/:id             → Evidence

GET  /api/admin/people             → { people: Person[] }                     (admin only)
POST /api/admin/people             { name, email, password, isAdmin } → Person
PATCH /api/admin/people/:id        { name?, password?, isAdmin? } → Person
```

**`/api/live`** is the one stream a tab keeps open. On connect it sends three events, the whole of
each part of the person's view: `me` (person and org), `library` (every node they can read, as
`GET /api/library`) and `matters` (as `GET /api/matters`). Afterwards, whenever a part changes, it
sends that part again, whole, and it replaces what the screen had. Changes are told in process by the
write paths (`server/bus.ts`: library routes, the input worker and pipeline, matter routes, the
agent's turns, admin edits), coalesced per org for 150 ms, then recomputed per connected person, since
grants make each library different; a part equal to the last one sent is not sent. No ids: a
reconnect starts over with the three parts. The deploy runs one process, so the bus sees every write;
two servers on one database (local development) do not see each other's.

Types (`server/api-types.ts` is the source of truth; the web app imports it):

```ts
type Person = { id: number; name: string; email: string; isAdmin: boolean };
type Level = "read" | "edit" | "manage";
type IngestStatus = { state: "queued" | "running" | "done" | "failed"; step: string; detail: string | null; error: string | null };
type LibraryNode = {
  id: number; parent: number | null; name: string; kind: "folder" | "document";
  path: string;               // "Contratos/Contrato 014-2024 Fornecedor B.pdf" (no "library/")
  level: Level;               // the person's effective level
  version: { n: number; hash: string; ext: string; mime: string; size: number; createdAt: string; createdBy: string | null } | null;
  ingest: IngestStatus | null;
  createdAt: string;
};
type Grant = { person: number; level: Level; node: number; nodePath: string; inherited: boolean; grantedBy: string | null; grantedAt: string };
type View =
  | { kind: "pages"; file: string; pages: { n: number; image: string }[] }          // image: "files/<hash12>.webp"
  | { kind: "docx"; file: string }
  | { kind: "sheet"; file: string; sheets: { name: string; rows: string[][] }[] }
  | { kind: "email"; file: string; headers: { name: string; value: string }[]; body: string; attachments: { id: number; name: string }[] }
  | { kind: "markdown"; file: string; text: string };
type MatterItem = { id: number; title: string; updatedAt: string; running: boolean };
type Message = { id: number; seq: number; role: "person" | "agent" | "notice"; text: string; author: string | null; turn: number | null; createdAt: string; mentions: { file: number; version: number }[] };
type Step = { id: number; turn: number; task: string | null; seq: number; title: string; tools: string[]; docs: number[]; error: boolean; at: string };
type WorkFile = { id: number; path: string; title: string | null; rev: number; updatedAt: string; author: string; isResult: boolean; stale: { reason: string } | null; task: string | null };
type WorkVersion = { file: number; n: number; content: string; author: string; summary: string | null; createdAt: string };
type Task = { id: string; title: string; status: "queued" | "running" | "done" | "partial" | "failed" | "cancelled"; folder: string; step: string | null };
type Evidence = { id: string; doc: number; path: string; quote: string; pages: number[]; boxes: { page: number; box: [number, number, number, number] }[]; exact: boolean; readable: boolean; view: View | null };
type MatterState = { matter: MatterItem; messages: Message[]; steps: Step[]; files: WorkFile[]; tasks: Task[]; evidence: Evidence[]; lastEvent: number };
type MatterEvent =
  | { kind: "message"; message: Message }
  | { kind: "step"; step: Step }
  | { kind: "turn"; turn: number; state: "running" | "done" | "failed"; error?: string }
  | { kind: "file"; file: WorkFile }
  | { kind: "task"; task: Task }
  | { kind: "evidence"; evidence: Evidence }
  | { kind: "delta"; turn: number; text: string };   // streaming text of the agent's message
type LiveEvent =
  | { kind: "me"; person: Person; org: { slug: string; name: string } }
  | { kind: "library"; nodes: LibraryNode[] }
  | { kind: "matters"; matters: MatterItem[] };
```

## 10. The web app

React 19, served by Bun's HTML import (`web/index.html`), one stylesheet (`web/style.css`). Notion's
structure for browsing the library, claude.ai's for the conversation and its work, LASTRAL's own colours
(warm near-white ground, ink text and primary action, greys, the highlighter for verified quotes).
Minimal: the sidebar, the screen and the pane share one ground, parted by
1px hairlines, each vertical one dragged to resize (the sidebar's width and each pane's share
remembered); a matter and a pane open with a head of one height (the title at the chrome's size,
its tools) over a hairline, level with the sidebar's first row, while the knowledge base and people
open with their title, large; no cards or shadows on the page, a shadow only on what floats (menus, the source card
on hover, dialogs, toasts); white only where something is typed. Every colour, size, radius and space is a
token of `web/style.css` named by its role (Radix's scale: ground, fill at rest, chosen; hairline;
three inks): two faces (the system sans for the app; Lora, self-hosted, for what documents and the agent
wrote: Markdown, results, email bodies), five text sizes (tiny, meta for the app's chrome, body for
reading, title, big), three weights, radii derived by nesting, a 4px spacing grid. A hover is one veil over the thing's own
fill, and veils stack: a tool under the pointer darkens over its row, which darkens too. Keyboard
focus is a ring outside the focused thing; a text field shows it on its frame (the box, the composer).
A name or title in the chrome stays on one line and fades out at the end when it does not fit, never
an ellipsis; prose wraps, links in it with it.
pt-BR throughout; labels of two or three words, no explanatory subtitles. The screens speak of
documents, results and sources, never of the platform's mechanics: no versions, revisions, Markdown,
work paths, task ids or input steps. Routes are English hashes:
`#/library`, `#/library/<id>`, `#/matters/<id>`, `#/matters/new` (the default), `#/people`.

- **Store** (`web/store.ts`): the person's view, in memory and in IndexedDB under `<org>:<person>`:
  who they are, the library, the matter list, each opened matter's `MatterState`, and the document
  views (by node id and version hash, kept once the document's input ended), work file versions (by
  file, the file's `rev` telling when more exist) and evidence (immutable) already seen. Screens read
  it with `useSyncExternalStore`; what it holds renders at once, and only a first-ever read waits
  ("Carregando…"). A reload renders from IndexedDB before the network answers. `/api/live` keeps the
  person, library and matter list current; an open matter is refreshed from `GET /api/matters/:id`
  under the stored state, then its event stream resumes with `?after=<lastEvent>` (only events newer
  than that state open a result beside the conversation). Writes stay plain API calls, made
  optimistic as in Linear and Notion: the change shows at once as if it worked (a sent message, a
  new matter with its question, a folder, sent files, a rename, a move, an archive, a grant), the
  answer then replaces the guess, a failure takes it back and says why, and the rest arrives through
  the streams, with no reloads or polling. Forms the server checks (login, a new person, a
  password) wait for its answer.
  Signing out (or a lost session) drops the stored view. A tab hidden for a minute lets go of
  `/api/live` and takes it again when shown (HTTP/1.1 allows six connections per server).
- **Login.**
- **Sidebar:** the LASTRAL logo; "Base de conhecimento" (a dot while documents are prepared) and
  "Nova consulta"; apart, without a heading, the person's matters (newest first, a dot while the
  agent works; on hover a ⋮ appears, the title's fade moving aside for it, with "Apagar" after a
  confirmation); "Pessoas" for admins; the person, with "Sair".
- **Base de conhecimento:** the title with a "Novo" button always in sight (sends files or adds a
  folder at the top), then one tree read as a table like "Pessoas" (Nome, Tipo, Modificado; hairlines between
  rows; a document's name without its extension, its kind in a word: Pasta, PDF, Word, Excel,
  E-mail, Nota, Imagem), folders and documents opened by chevrons (an email's attachments under it), what is open
  remembered; a folder's hover "+" adds inside it; every row's hover "…" has
  rename, move, access (for `manage`) and archive. Files dropped on a folder go into it. A row shows
  "Preparando" (or the page being read) while its input runs, "Não foi possível ler" with retry when
  it failed, and when it changed (a folder, when anything in it last did). A document opens in a pane on
  the right (the tree stays), resizable.
- **Consulta:** the conversation in a reading column, the composer under it. The agent's work in a
  turn is one line: the step it is on while it works ("Pensando" before the first, with no
  ellipsis, as step titles have none), then "N passos · M documentos"; opened, each
  step's title with an icon for what it did and the documents it read (never code or output). A
  card per mentioned result (its first heading, when it was updated, "Desatualizado"); a result the
  agent just delivered opens beside the conversation. Running tasks show their title and step.
- **Pane** (beside the tree or the conversation): a result (its newest text, when it was updated,
  the stale warning with "Atualizar") or an original. An original opened from a result goes on top
  of it, with a way back. Every pane has one frame, whatever it shows: the head (icon, name, download
  for an original, close); one line under it (where the document lies, when it changed and who
  brought it; a result's last update; an evidence's section); the quote it was opened at; then the
  content scrolling under them, which fades in under those lines. Reading (a note, an email, a
  result) keeps the conversation's column; paper (PDF, scans, DOCX) fits the pane's width up to that
  column and zooms; a sheet takes the whole pane. What moves through a document (the page in view,
  which takes a number to jump to, and the zoom; a workbook's sheets) floats in one bar at the pane's
  foot. Loading, failure (with retry or the original to download), no preview and "Fonte fora do
  seu acesso" are one centred state.
- **Original:** PDF and images: the page renders at the pane's width, loaded as they near the view,
  the evidence boxes drawn over them; DOCX: docx-preview's pages without its wrapper, shadows or
  emoji, in the app's type where the document's font is missing, scaled to the same width, tracked
  changes and comments in the app's colours, the quote marked; sheet: a grid scrolling both ways
  inside the pane, its header row and row numbers fixed, numbers and dates on the right, the quoted
  row marked; email: the subject, sender and date, recipients, the attachments as chips that open in
  the pane, then the body with earlier messages quoted under a rule; note: rendered Markdown. Opened
  at an evidence, its quote stays above the original, which scrolls to it; a click on the quote
  brings it back, and when the original does not show it the quote says so.
- **Rendering:** markdown-it (`html: false`); `[[E101]]` becomes a citation numbered in the order
  the text cites (hover: document, section, page, the quote and, for scans, the passage cropped
  from the page; click: the original at the quote); `[[library/…]]` / `[[work/…]]` a link with the
  item's icon; table cells starting with `**Conflito:**` or `**Lacuna:**` are tinted.
- **Pessoas:** people (create, password, admin flag).

## 11. Demo scenario (synthetic data, marked as simulated)

Org `demo` (Construtora Alfa, legal team). Library:
```
Contratos/Contrato 014-2024 Fornecedor B.pdf     scanned, 7 pages; 30-day notice; two signatures, notarial stamp, Annex I table
Contratos/Contrato 020-2024 Fornecedor D.pdf     scanned, 6 pages; 90-day notice
Aditivos/1º Aditivo Contrato 020-2024.pdf        scanned and signed; notice 90 → 45 days
Cadastro/Fornecedores.xlsx                       sheets "Ativos" (A 011/2024, B 014/2024, D 020/2024) and "Inativos" (C 017/2024)
E-mails/Re Renovação contrato 014.eml            with the attachment "Minuta 2º aditivo 014.docx": tracked change 30 → 60 days, unsigned, undated
Notas/Signatário do Contrato 014.md              Ana's note: the unclear signer name is João Pereira
held back: Aditivos/2º Aditivo Contrato 014-2024.pdf   scanned, signed by both, notarized; notice 30 → 60 days
```
People: Ana Souza (legal, edit on everything), Carla Dias (procurement, read on `Cadastro` only),
Admin (manages people; `manage` on every top folder, granted, since being admin grants nothing).

Runs:
1. Ana asks which active contracts renew automatically, which notice applies today and what needs
   review → 014: 30 days, conflict with the unsigned 60-day draft; 020: 45 days by the amendment;
   011: gap, listed as active but the contract is not in the library.
2. The 2nd amendment of 014 enters → the result is stale → "Atualizar" → only the 014 row changes,
   to 60 days with the new evidence.
3. Carla asks the same → the agent cannot see the contracts and reports the gap without leaking.
