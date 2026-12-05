// The person's view, kept in the browser (docs/design.md, section 10): who they are, their library,
// their matters, each matter they opened, and the views, work versions and evidence they have seen.
// It lives in memory and in IndexedDB, per organization and person, so a screen shows what it
// showed before at once, and a reload shows it before the network answers. `/api/live` keeps the
// first three current (each change sends a part whole, which replaces what was here); a matter's
// own stream keeps it current while open. Screens read it with `useStore`; writes stay API calls.
import { useSyncExternalStore } from "react";
import { api, SIGNED_OUT, type Evidence, type LibraryNode, type LiveEvent, type MatterItem, type MatterState, type Person, type View, type WorkVersion } from "./api.ts";
import { isRunning } from "./format.ts";

export type Me = { person: Person; org: { slug: string; name: string } };

/** An opened matter: its state, plus what only lives while it is watched. */
export type MatterLive = {
  state: MatterState;
  running: boolean;
  /** The agent's text as it streams, per turn, until its message arrives. */
  deltas: Record<number, string>;
};

export type Data = {
  /** "booting" until the saved view is read and, without one, until the server says who is signed in. */
  status: "booting" | "signed-out" | "signed-in";
  me: Me | null;
  nodes: LibraryNode[] | null;
  matters: MatterItem[] | null;
  opened: Record<number, MatterLive>;
  /** By `viewKey`: a view only changes with its document's version. */
  views: Record<string, View>;
  /** By work file: its versions, oldest first, as far as they were seen (the file's rev says if more exist). */
  versions: Record<number, WorkVersion[]>;
  evidence: Record<string, Evidence>;
};

type Saved = Omit<Data, "status" | "opened"> & { opened: Record<number, MatterState> };

const empty = (status: Data["status"]): Data => ({ status, me: null, nodes: null, matters: null, opened: {}, views: {}, versions: {}, evidence: {} });

let data: Data = empty("booting");
/** Whose view this is, "<org>:<person>"; also the IndexedDB key. */
let who: string | null = null;
const WHO = "lastral.who";
const listeners = new Set<() => void>();

function set(next: Partial<Data>) {
  data = { ...data, ...next };
  for (const l of listeners) l();
  if (who && data.status === "signed-in") save();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** A part of the store; the selector must return what the store holds (not a new object), or React renders forever. */
export function useStore<T>(select: (d: Data) => T): T {
  return useSyncExternalStore(subscribe, () => select(data));
}

export const snapshot = (): Data => data;

// IndexedDB: one record per person, the whole saved view, written shortly after it changes.

let opening: Promise<IDBDatabase> | null = null;

function idb(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("lastral", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("views");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

async function idbDo<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const req = run(db.transaction("views", mode).objectStore("views"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    if (!who) return;
    const opened: Record<number, MatterState> = {};
    for (const [id, m] of Object.entries(data.opened)) opened[Number(id)] = m.state;
    const saved: Saved = { me: data.me, nodes: data.nodes, matters: data.matters, opened, views: data.views, versions: data.versions, evidence: data.evidence };
    const key = who;
    void idbDo("readwrite", (s) => s.put(saved, key)).catch((e) => console.warn("saving the view failed", e));
  }, 400);
}

function forget() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const key = who;
  if (key) void idbDo("readwrite", (s) => s.delete(key)).catch(() => {});
  localStorage.removeItem(WHO);
  who = null;
}

const whoOf = (me: Me) => `${me.org.slug}:${me.person.id}`;

// The live stream, one per tab.

let source: EventSource | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
let hiddenTimer: ReturnType<typeof setTimeout> | undefined;

function onLive(e: MessageEvent) {
  let event: LiveEvent;
  try {
    event = JSON.parse(e.data);
  } catch {
    return;
  }
  if (event.kind === "me") {
    const me = { person: event.person, org: event.org };
    // The cookie now belongs to someone else (signed in from another tab): the previous view goes,
    // and theirs starts empty.
    if (who !== whoOf(me)) {
      forget();
      who = whoOf(me);
      localStorage.setItem(WHO, who);
      data = empty("signed-in");
    }
    set({ me, status: "signed-in" });
  } else if (event.kind === "library") set({ nodes: event.nodes });
  else set({ matters: event.matters });
}

function connect() {
  clearTimeout(retry);
  source?.close();
  const es = new EventSource("/api/live");
  source = es;
  es.onmessage = onLive;
  es.onerror = () => {
    // A dropped connection reconnects by itself; a refused one (401, 5xx) is closed for good.
    if (es.readyState !== EventSource.CLOSED || source !== es) return;
    source = null;
    // Asking who is signed in tells a lost session (it fires SIGNED_OUT) from a server that is down.
    api("/me").then(
      () => (retry = setTimeout(connect, 1000)),
      () => data.status !== "signed-out" && (retry = setTimeout(connect, 3000)),
    );
  };
}

function disconnect() {
  clearTimeout(retry);
  source?.close();
  source = null;
}

// Browsers open at most six connections per server over HTTP/1.1 (local development), and each
// tab holds this stream and maybe a matter's: a tab hidden for a while lets go of this one and
// takes it again, getting the whole view, when it shows.
document.addEventListener("visibilitychange", () => {
  clearTimeout(hiddenTimer);
  if (document.visibilityState === "hidden") hiddenTimer = setTimeout(disconnect, 60_000);
  else if (!source && data.status === "signed-in") connect();
});

/** Shows the saved view of whoever was signed in here, then follows the live one. */
export async function boot() {
  const saved = localStorage.getItem(WHO);
  if (saved) {
    const record = await idbDo<Saved | undefined>("readonly", (s) => s.get(saved)).catch(() => undefined);
    if (record?.me) {
      who = saved;
      const opened: Record<number, MatterLive> = {};
      for (const [id, state] of Object.entries(record.opened)) opened[Number(id)] = { state, running: state.matter.running, deltas: {} };
      data = { ...record, opened, status: "signed-in" };
      for (const l of listeners) l();
    }
  }
  connect();
}

export function signIn(me: Me) {
  forget();
  who = whoOf(me);
  localStorage.setItem(WHO, who);
  data = empty("signed-in");
  set({ me });
  connect();
}

/** Drops the view here: the next person on this browser must not see it. */
export function signOut() {
  disconnect();
  forget();
  data = empty("signed-out");
  for (const l of listeners) l();
}

window.addEventListener(SIGNED_OUT, signOut);

// What screens put in the store: a write's answer before the stream brings it, and what they read.

export function upsertNodes(nodes: LibraryNode[]) {
  const byId = new Map((data.nodes ?? []).map((n) => [n.id, n]));
  for (const n of nodes) byId.set(n.id, n);
  set({ nodes: [...byId.values()] });
}

/** An archived node leaves with everything below it. */
export function removeNode(id: number) {
  const node = data.nodes?.find((n) => n.id === id);
  if (!node) return;
  set({ nodes: data.nodes!.filter((n) => n.id !== id && !n.path.startsWith(`${node.path}/`)) });
}

/** A deleted matter leaves the list and the kept views. */
export function removeMatter(id: number) {
  const opened = { ...data.opened };
  delete opened[id];
  set({ matters: (data.matters ?? []).filter((m) => m.id !== id), opened });
}

export function upsertMatter(item: MatterItem) {
  set({ matters: [item, ...(data.matters ?? []).filter((m) => m.id !== item.id)] });
}

export function updateMatter(id: number, change: (m: MatterLive | null) => MatterLive | null) {
  const had = data.opened[id] ?? null;
  const next = change(had);
  if (next === had) return;
  const opened = { ...data.opened };
  if (next) opened[id] = next;
  else delete opened[id];
  set({ opened });
}

/**
 * Where a document's view is kept: its id and version. Not while its input runs, since a scan's
 * pages appear only when it is read; nor without the library, which says the version.
 */
export function viewKey(id: number): string | null {
  const node = data.nodes?.find((n) => n.id === id);
  if (!node?.version) return null;
  if (isRunning(node.ingest)) return null;
  return `${id}:${node.version.hash}`;
}

/** A document's view: the kept one, or asked of the API and kept. */
export async function loadView(id: number): Promise<View> {
  const key = viewKey(id);
  const had = key ? data.views[key] : undefined;
  if (had) return had;
  const view = await api<View>(`/library/nodes/${id}/view`);
  if (key && viewKey(id) === key) set({ views: { ...dropPrefix(data.views, `${id}:`), [key]: view } });
  return view;
}

export function putVersions(file: number, list: WorkVersion[]) {
  set({ versions: { ...data.versions, [file]: [...list].sort((a, b) => a.n - b.n) } });
}

const asked = new Map<string, Promise<Evidence>>();

/** An evidence by id: a quote and where it lies never change, so it is asked once and kept. */
export function loadEvidence(id: string): Promise<Evidence> {
  const had = data.evidence[id];
  if (had) return Promise.resolve(had);
  let p = asked.get(id);
  if (!p) {
    p = api<Evidence>(`/evidence/${encodeURIComponent(id)}`).then((ev) => {
      set({ evidence: { ...data.evidence, [id]: ev } });
      return ev;
    });
    p.catch(() => {}).finally(() => asked.delete(id));
    asked.set(id, p);
  }
  return p;
}

function dropPrefix<T>(map: Record<string, T>, prefix: string): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(map)) if (!k.startsWith(prefix)) out[k] = v;
  return out;
}
