-- The schema of one organization. `server/migrate.ts` runs it with the search_path set to the
-- org's schema (org_<slug>), after the shared part in `public` (see public.sql). Idempotent.

create table if not exists person (
  id bigserial primary key,
  name text not null,
  email text not null unique,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

-- Layer 1: folders and documents. An email's attachments are documents under the email document.
create table if not exists node (
  id bigserial primary key,
  parent bigint references node(id),
  name text not null,
  kind text not null check (kind in ('folder', 'document')),
  -- "Contratos/Contrato 014-2024 Fornecedor B.pdf": the names from the root, without "library/".
  path text not null,
  current_version bigint,
  created_by bigint references person(id),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index if not exists node_live_path on node(path) where archived_at is null;
create index if not exists node_parent on node(parent);

create table if not exists doc_version (
  id bigserial primary key,
  node bigint not null references node(id),
  n int not null,
  hash text not null,         -- hash12 of the original
  ext text not null,          -- "pdf", without the dot
  mime text not null,
  size bigint not null,
  created_by bigint references person(id),
  created_at timestamptz not null default now(),
  unique (node, n)
);
create index if not exists doc_version_hash on doc_version(hash);

-- Who may do what under a folder or document. Levels only add up down the tree.
create table if not exists access (
  node bigint not null references node(id),
  person bigint not null references person(id),
  level text not null check (level in ('read', 'edit', 'manage')),
  granted_by bigint references person(id),
  granted_at timestamptz not null default now(),
  primary key (node, person)
);

-- Every change to the library, in order: what makes a result stale.
create table if not exists library_change (
  seq bigserial primary key,
  node bigint not null references node(id),
  kind text not null check (kind in ('added', 'version', 'renamed', 'moved', 'archived')),
  path text not null,         -- the node's path after the change
  old_path text,
  by_person bigint references person(id),
  at timestamptz not null default now()
);

create table if not exists ingest_job (
  id bigserial primary key,
  version bigint not null references doc_version(id),
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed')),
  step text not null default 'received',
  detail text,
  error text,
  attempts int not null default 0,
  textract_job text,
  locked_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists ingest_job_open on ingest_job(state) where state in ('queued', 'running');

-- Layer 2, one per original (by hash): the Markdown lives in S3.
create table if not exists transcription (
  hash text primary key,
  mime text not null,
  markdown_key text not null,
  pages int,
  page_images text[] not null default '{}',  -- "files/<hash12>.png" for each page, in order
  parts text[] not null default '{}',        -- every "files/…" name extracted from this original
  created_at timestamptz not null default now()
);

-- The words Textract read, with their boxes: how a quote is found on the page.
create table if not exists word (
  hash text not null,
  page int not null,
  seq int not null,
  text text not null,
  box real[] not null,        -- left, top, width, height; normalized 0..1 to the page
  primary key (hash, page, seq)
);

-- Layer 3: the index. A document's own node has title_path = '{}'.
create table if not exists section (
  id bigserial primary key,
  doc bigint not null references node(id),
  hash text not null,
  ord int not null,
  title_path text[] not null,
  depth int not null,
  title text not null,
  text text not null,
  pages int[] not null default '{}',
  words int not null,
  tsv tsvector generated always as (to_tsvector('public.pt', title || ' ' || text)) stored
);
create index if not exists section_doc on section(doc, ord);
create index if not exists section_text_trgm on section using gin (text gin_trgm_ops);
create index if not exists section_title_trgm on section using gin (title gin_trgm_ops);
create index if not exists section_tsv on section using gin (tsv);

create table if not exists matter (
  id bigserial primary key,
  title text not null,
  owner bigint not null references person(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- A deleted matter leaves every list and route but keeps its record, as an archived node does.
alter table matter add column if not exists archived_at timestamptz;

create table if not exists matter_share (
  matter bigint not null references matter(id),
  person bigint not null references person(id),
  primary key (matter, person)
);

-- Every document read in a matter: whoever the matter is shared with must be able to read them all.
create table if not exists matter_source (
  matter bigint not null references matter(id),
  doc bigint not null references node(id),
  first_read_at timestamptz not null default now(),
  primary key (matter, doc)
);

create table if not exists task (
  id bigserial primary key,
  matter bigint not null references matter(id),
  n int not null,             -- shown as T<n>
  title text not null,
  brief text not null,
  folder text not null,       -- "tasks/T3 Contrato 014", under work/
  scope text[],
  effort text not null default 'medium',
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'partial', 'failed', 'cancelled')),
  report jsonb,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (matter, n)
);

-- One run of an agent (the lead or a task) from a message to its final text.
create table if not exists turn (
  id bigserial primary key,
  matter bigint not null references matter(id),
  task bigint references task(id),
  person bigint not null references person(id),  -- whose access the agent uses
  state text not null default 'running' check (state in ('running', 'done', 'failed')),
  error text,
  scopes text[] not null default '{}',            -- library paths the tools consulted
  seen_seq bigint not null default 0,             -- last library_change.seq when it started
  usage jsonb not null default '{}',
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

-- The raw API history of each agent (task null = the lead), replayed unchanged and only appended to.
create table if not exists api_message (
  matter bigint not null references matter(id),
  task bigint references task(id),
  seq int not null,
  role text not null check (role in ('user', 'assistant')),
  content jsonb not null,
  turn bigint references turn(id),
  created_at timestamptz not null default now()
);
create unique index if not exists api_message_seq on api_message(matter, coalesce(task, 0), seq);

-- What people see in the conversation.
create table if not exists message (
  id bigserial primary key,
  matter bigint not null references matter(id),
  seq int not null,
  role text not null check (role in ('person', 'agent', 'notice')),
  text text not null,
  author bigint references person(id),
  turn bigint references turn(id),
  created_at timestamptz not null default now(),
  unique (matter, seq)
);

create table if not exists step (
  id bigserial primary key,
  turn bigint not null references turn(id),
  seq int not null,
  title text not null default '',
  code text not null default '',
  output text not null default '',
  error boolean not null default false,
  -- What a person sees of the step: the tools it used and the documents it showed the agent.
  tools text[] not null default '{}',
  docs bigint[] not null default '{}',
  at timestamptz not null default now()
);
alter table step add column if not exists tools text[] not null default '{}';
alter table step add column if not exists docs bigint[] not null default '{}';
create index if not exists step_turn on step(turn, seq);

create table if not exists work_file (
  id bigserial primary key,
  matter bigint not null references matter(id),
  path text not null,         -- relative to work/: "Renovação e aviso prévio.md"
  task bigint references task(id),
  created_at timestamptz not null default now(),
  unique (matter, path)
);

create table if not exists work_version (
  id bigserial primary key,
  file bigint not null references work_file(id),
  n int not null,
  content text not null,
  author_kind text not null check (author_kind in ('person', 'agent', 'task')),
  author_person bigint references person(id),
  author_task bigint references task(id),
  turn bigint references turn(id),
  summary text,
  scopes text[] not null default '{}',
  seen_seq bigint not null default 0,
  created_at timestamptz not null default now(),
  unique (file, n)
);

-- A message pointing at a version of a work file: that file is a result.
create table if not exists mention (
  message bigint not null references message(id),
  file bigint not null references work_file(id),
  version int not null,
  primary key (message, file)
);

-- A quote verified to exist literally in a section. Shown as E<id>; ids come from one sequence per org.
create table if not exists evidence (
  id bigserial primary key,
  doc bigint not null references node(id),
  hash text not null,
  title_path text[] not null,
  quote text not null,
  pages int[] not null default '{}',
  boxes jsonb not null default '[]',  -- [{ page, box: [left, top, width, height] }]
  exact boolean not null default true,
  matter bigint references matter(id),
  task bigint references task(id),
  created_at timestamptz not null default now(),
  unique (hash, title_path, quote)
);

-- The stream a matter's screen follows; `seq` is the SSE event id.
create table if not exists matter_event (
  matter bigint not null references matter(id),
  seq bigserial,
  kind text not null,
  data jsonb not null,
  at timestamptz not null default now(),
  primary key (matter, seq)
);
