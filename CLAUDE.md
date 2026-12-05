# LASTRAL

Read `docs/design.md` before changing anything: it is the contract for the whole codebase (layers,
notation, index rules, agent tools, schema, HTTP API, screens, demo). `server/schema.sql`,
`server/public.sql`, `server/api-types.ts` and `server/ingest/engine.ts` are the shared contracts in
code.

## Rules

- Internal names are English: code, identifiers, tables, routes, notation, agent paths and prompts.
  What people read is pt-BR (UI, messages, figure descriptions). Content keeps its own language.
- Bun + TypeScript, Hono for the API, React 19 for `web/`, `postgres` (porsager) for SQL, the AWS SDK
  v3 for S3 and Textract, `@anthropic-ai/bedrock-sdk` (`server/ai.ts`) for Claude.
- Do not add dependencies; everything planned is already installed. If one is truly needed, say so
  in your report instead of adding it.
- Stay inside the files your task owns. If a shared contract must change, make the smallest
  additive change and call it out in your report.
- Comments say why, briefly. No dead code, no speculative options.
- Check with `bun run check` (typecheck) and `bun test`. Errors in files outside your task, from work
  in progress elsewhere, are not yours to fix.
- Commits follow Conventional Commits, with a body when the subject is not enough.

## Running

- `.env` (never committed, never printed) holds the AWS credentials (`us-east-1`), `DATABASE_URL`
  and `BUCKET`. In a worktree, copy it from `/Users/me/dev/hackathon/glis/.env`.
- `bun dev` serves the app and the API on port 3000. `bun run seed` creates the demo org.
- The database and bucket are shared by every checkout: create test data under an org slug of your
  own (e.g. `test-<yourtask>`), never in `demo`.
- Other sessions share this machine: avoid heavy parallel jobs.
