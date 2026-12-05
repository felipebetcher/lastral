// The bucket: originals and their parts under orgs/<org>/files/, transcriptions under
// orgs/<org>/transcriptions/. A file is named by the first 12 hex chars of its sha256.
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { env } from "./env.ts";

export const s3 = new S3Client({ region: env.region });

export const keys = {
  /** `name` is "<hash12>.<ext>", as in the address "files/<hash12>.<ext>". */
  file: (org: string, name: string) => `orgs/${org}/files/${name}`,
  transcription: (org: string, hash: string) => `orgs/${org}/transcriptions/${hash}.md`,
};

export function hash12(bytes: Uint8Array | string): string {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 12);
}

export async function put(key: string, body: Uint8Array | string, contentType: string) {
  await s3.send(new PutObjectCommand({ Bucket: env.bucket, Key: key, Body: body, ContentType: contentType }));
}

export async function get(key: string): Promise<Uint8Array> {
  const out = await s3.send(new GetObjectCommand({ Bucket: env.bucket, Key: key }));
  return await out.Body!.transformToByteArray();
}

export async function getText(key: string): Promise<string> {
  return new TextDecoder().decode(await get(key));
}

export async function exists(key: string): Promise<boolean> {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: env.bucket, Key: key }));
    return true;
  } catch (e: any) {
    if (e?.$metadata?.httpStatusCode === 404 || e?.name === "NotFound") return false;
    throw e;
  }
}

/** Stores a file of an organization by its hash (once) and returns its name, "<hash12>.<ext>". */
export async function putFile(org: string, bytes: Uint8Array, ext: string, mime: string): Promise<string> {
  const name = `${hash12(bytes)}.${ext}`;
  const key = keys.file(org, name);
  if (!(await exists(key))) await put(key, bytes, mime);
  return name;
}
