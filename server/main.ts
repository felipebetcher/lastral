// One process: the web app (Bun's HTML import, bundled on the fly) and the API under /api, plus the
// input worker and the agents, which run in the background of this same process.
import { HeadBucketCommand } from "@aws-sdk/client-s3";
import { Hono } from "hono";
import index from "../web/index.html";
import { admin } from "./admin.ts";
import { auth, requireAdmin, requireSession } from "./auth.ts";
import type { AppEnv } from "./context.ts";
import { sql } from "./db.ts";
import { env } from "./env.ts";
import { startWorker } from "./ingest/worker.ts";
import { files } from "./library/files.ts";
import { library } from "./library/routes.ts";
import { live } from "./live.ts";
import { evidence } from "./matters/evidence.ts";
import { matters } from "./matters/routes.ts";
import { migrate } from "./migrate.ts";
import { s3 } from "./s3.ts";

const api = new Hono<AppEnv>().basePath("/api");

api.get("/health", async (c) => {
  await sql()`select 1`;
  await s3.send(new HeadBucketCommand({ Bucket: env.bucket }));
  return c.json({ db: true, s3: true });
});

api.route("/", auth);
for (const prefix of ["/live", "/library", "/files", "/matters", "/evidence", "/admin"]) {
  api.use(prefix, requireSession);
  api.use(`${prefix}/*`, requireSession);
}
api.use("/admin/*", requireAdmin);
api.route("/live", live);
api.route("/library", library);
api.route("/files", files);
api.route("/matters", matters);
api.route("/evidence", evidence);
api.route("/admin", admin);

api.onError((err, c) => {
  console.error(err);
  return c.json({ error: err.message }, 500);
});

await migrate();
startWorker();

const server = Bun.serve({
  port: env.port,
  // SSE streams send a heartbeat every 15 s, well inside this.
  idleTimeout: 120,
  routes: {
    "/api/*": api.fetch,
    "/*": index,
  },
  development: env.production ? false : { hmr: true, console: true },
});

console.log(`LASTRAL on ${server.url}`);
