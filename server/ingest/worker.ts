// The input worker: takes queued jobs of every organization and runs the pipeline, a few at a time
// (most of a job is waiting on Textract). A job whose worker died is taken again after 10 minutes.
import { changed } from "../bus.ts";
import { dbOf, sql } from "../db.ts";
import { runJob, type Job } from "./pipeline.ts";

const PARALLEL = 3;
let running = 0;

async function claim(org: string): Promise<Job | null> {
  const [job] = await dbOf(org)<Job[]>`
    update ingest_job set state = 'running', attempts = attempts + 1, locked_at = now(), updated_at = now()
    where id = (
      select id from ingest_job
      where state = 'queued' or (state = 'running' and locked_at < now() - interval '10 minutes')
      order by id for update skip locked limit 1
    )
    returning id, version`;
  if (job) changed(org, "library");
  return job ?? null;
}

async function tick() {
  const orgs = await sql()<{ slug: string }[]>`select slug from public.org`;
  for (const { slug } of orgs) {
    while (running < PARALLEL) {
      const job = await claim(slug);
      if (!job) break;
      running++;
      runJob(dbOf(slug), slug, job)
        .catch(async (err: Error) => {
          console.error(`ingest job ${slug}/${job.id} failed:`, err);
          await dbOf(slug)`update ingest_job set state = 'failed', error = ${err.message}, updated_at = now() where id = ${job.id}`;
          changed(slug, "library");
        })
        .finally(() => running--);
    }
  }
}

export function startWorker() {
  const loop = async () => {
    try {
      await tick();
    } catch (err) {
      console.error("ingest worker:", err);
    }
    setTimeout(loop, 1500);
  };
  void loop();
}
