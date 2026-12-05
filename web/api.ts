// The HTTP API (docs/design.md, section 9): JSON in and out, the session in a cookie.
export type * from "../server/api-types.ts";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** Fired when the session is gone, so the app shows the login again. */
export const SIGNED_OUT = "lastral:signed-out";

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const form = init.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: init.body === undefined || form ? undefined : { "content-type": "application/json" },
    body: init.body === undefined ? undefined : form ? (init.body as FormData) : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    if (res.status === 401 && path !== "/login") window.dispatchEvent(new Event(SIGNED_OUT));
    throw new ApiError(typeof data.error === "string" ? data.error : `Erro ${res.status}`, res.status, data);
  }
  return data as T;
}

/** The URL of a stored part, given as "files/<hash12>.<ext>" or "<hash12>.<ext>". */
export function fileUrl(name: string): string {
  return `/api/files/${encodeURIComponent(name.replace(/^files\//, ""))}`;
}

export function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
