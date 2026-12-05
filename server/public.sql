-- What every organization shares: the extensions, the Portuguese text search, and who logs in where.
create extension if not exists pg_trgm;
create extension if not exists unaccent;

do $$
begin
  if not exists (select 1 from pg_ts_config where cfgname = 'pt') then
    create text search configuration public.pt (copy = portuguese);
    alter text search configuration public.pt
      alter mapping for hword, hword_part, word with unaccent, portuguese_stem;
  end if;
end $$;

create table if not exists public.org (
  slug text primary key,
  name text not null,
  language text not null default 'pt-BR',
  created_at timestamptz not null default now()
);

create table if not exists public.login (
  email text primary key,
  org text not null references public.org(slug),
  person bigint not null,
  password_hash text not null
);

create table if not exists public.session (
  token text primary key,
  org text not null references public.org(slug),
  person bigint not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
