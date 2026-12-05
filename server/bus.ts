// What changed in an organization, told by its write paths to whoever shows it live (`/api/live`).
// The API, the input worker and the agents run in one process, so an in-process bus sees every write.
export type Part = "me" | "library" | "matters";

type Listener = (org: string, part: Part) => void;

const listeners = new Set<Listener>();

export function changed(org: string, part: Part) {
  for (const l of listeners) l(org, part);
}

export function onChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
