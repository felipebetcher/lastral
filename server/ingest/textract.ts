// Async Textract (LAYOUT, TABLES, SIGNATURES) on an original already in the bucket. Async is the
// only Textract mode that reads multi-page PDFs; it works for single images too.
import {
  GetDocumentAnalysisCommand,
  StartDocumentAnalysisCommand,
  TextractClient,
  type Block,
  type GetDocumentAnalysisCommandOutput,
} from "@aws-sdk/client-textract";
import { env } from "../env.ts";

/** What the engine keeps of a Textract response: enough to map it again from a saved JSON. */
export type Analysis = { pages: number; blocks: Block[] };

let client: TextractClient | undefined;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function analyze(
  key: string,
  progress: (step: string, detail?: string) => Promise<void>,
  pagesHint?: number,
): Promise<Analysis> {
  client ??= new TextractClient({ region: env.region });
  const { JobId } = await client.send(
    new StartDocumentAnalysisCommand({
      DocumentLocation: { S3Object: { Bucket: env.bucket, Name: key } },
      FeatureTypes: ["LAYOUT", "TABLES", "SIGNATURES"],
    }),
  );
  if (!JobId) throw new Error("Textract did not return a job id");
  await progress("reading", pagesHint ? `${pagesHint} ${pagesHint === 1 ? "página" : "páginas"}` : undefined);

  // Textract only says IN_PROGRESS until the whole job is done, so page progress comes from the
  // result pages as they are fetched.
  let out: GetDocumentAnalysisCommandOutput;
  for (;;) {
    out = await client.send(new GetDocumentAnalysisCommand({ JobId, MaxResults: 1000 }));
    if (out.JobStatus === "SUCCEEDED" || out.JobStatus === "PARTIAL_SUCCESS") break;
    if (out.JobStatus === "FAILED") throw new Error(`Textract: ${out.StatusMessage ?? "falha na leitura"}`);
    await sleep(2000);
  }

  const pages = out.DocumentMetadata?.Pages ?? 0;
  const blocks: Block[] = [...(out.Blocks ?? [])];
  let lastPage = 0;
  const report = async () => {
    const page = blocks.at(-1)?.Page ?? 0;
    if (page > lastPage) {
      lastPage = page;
      await progress("reading", `página ${page} de ${pages}`);
    }
  };
  await report();
  while (out.NextToken) {
    out = await client.send(new GetDocumentAnalysisCommand({ JobId, MaxResults: 1000, NextToken: out.NextToken }));
    blocks.push(...(out.Blocks ?? []));
    await report();
  }
  if (out.Warnings?.length) console.warn("textract warnings", key, out.Warnings);
  return { pages, blocks };
}
