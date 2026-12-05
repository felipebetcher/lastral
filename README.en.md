# LASTRAL

[Português](README.md)

A legal knowledge base where a team keeps its documents and asks **Astor**, a research assistant that reads, compares and answers quoting the exact passage of each document. Built for the BLIS II hackathon (track 1: contracts and amendments, the renewal rule and notice period per supplier, with the quote that supports each finding).

## What it does

- **Knowledge base** with folders, documents, versions and per-folder or per-document permissions (`read`, `edit`, `manage`).
- **Faithful reading of the originals**:
  - PDFs, scanned ones included, with signatures, stamps and illegible spans marked;
  - DOCX, with tracked changes and comments;
  - spreadsheets;
  - emails, with their attachments as documents;
  - Markdown notes.
- **Matters**: each conversation with Astor has its own workspace. Long answers become results, such as review tables with one row per contract, and every finding points to a verified quote.
- **Sources in sight**:
  - hovering a citation shows the passage and the page crop;
  - clicking it opens the original at the highlight.
- **Live results**: when a document that affects a result arrives, the result is marked stale with the reason. "Atualizar" redoes only what changed, and its history shows the difference.
- **Access kept**: Astor reads with the eyes of the person who asked. What they cannot read does not exist for it, and the answer states the gap without leaking.

## How it works

1. **Library**: the files as people bring them.
2. **Transcription**: a 1:1 translation of each original into Markdown with TEI elements (page, figure, stamp, unclear span, proposed change), made at input with Amazon Textract and one engine per format.
3. **Index**: sections derived from the document's own headings, for search and addressing (`library/Contratos/Contrato 014-2024 Fornecedor B.pdf/CLÁUSULA NONA – DA VIGÊNCIA E RENOVAÇÃO`).

Astor runs on Claude Opus 5.5 (Amazon Bedrock) with a single tool: TypeScript code in a QuickJS sandbox, with functions to list, search, read, cite, write results and split work into parallel tasks. A citation exists only if its words are literally in the document.

The whole system's contract (layers, notation, API, screens, demo) is [`docs/design.md`](docs/design.md).

## Stack

Bun and TypeScript, Hono for the API, React 19 for the app, Postgres (one schema per organization), S3, Textract and Claude on Bedrock. The infrastructure is AWS CDK: ECS Fargate, RDS and CloudFront.

## Running locally

Requirements: [Bun](https://bun.sh), AWS credentials in `us-east-1` with access to Bedrock, Textract and S3, a Postgres database and an S3 bucket.

```sh
bun install
cp /path/to/your/.env .env     # AWS_*, DATABASE_URL and BUCKET
bun dev                        # app and API on http://localhost:3000
```

To create the demo organization with synthetic data:

```sh
bun scripts/demo/generate.ts   # writes the documents to data/demo/
bun run seed                   # creates the "demo" org, its people, and uploads the documents
bun run seed --reset           # starts the demo over
```

Checks: `bun run check` (types) and `bun test`.

## Deploy

```sh
bunx cdk deploy Lastral -c service=true --outputs-file infra/outputs.json
bun scripts/env.ts             # writes .env from the stack's outputs
```

## Layout

```
server/          API (Hono), agent, input pipeline, access
  agent/         Astor: prompt, tools, sandbox, tasks
  ingest/        per-format engines, Textract, figures, sections
  library/       knowledge base and permissions
  matters/       matters, results, citations
web/             React app
scripts/         seed and demo data generation
infra/           AWS CDK stack
docs/design.md   the system's contract
```

The demo data is synthetic.
