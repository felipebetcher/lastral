// What every screen shares: who is signed in, the library as the person sees it, and the line that
// tells what just happened. A screen with a pane says what opens in it (`PaneContext`); a matter adds
// its evidence and work files (`MatterContext`) for what its text names.
import { createContext, useContext } from "react";
import type { Evidence, LibraryNode, Person } from "./api.ts";

export type App = {
  person: Person;
  org: { slug: string; name: string };
  /** The library as the person sees it, kept current by the store; null until it first arrives. */
  nodes: LibraryNode[] | null;
  notify(text: string, tone?: "neutral" | "danger"): void;
};

export const AppContext = createContext<App | null>(null);

export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error("useApp outside the app");
  return app;
}

/** What a pane beside a screen shows: an original (at an evidence, or a document), a matter's result or its files. */
export type PaneTarget = { kind: "evidence"; id: string } | { kind: "node"; id: number } | { kind: "result"; file: number; version: number | null } | { kind: "files" };

export type Pane = {
  open(target: PaneTarget): void;
  /** What the pane shows now, so what names it can say so. */
  current: PaneTarget | null;
};

export const PaneContext = createContext<Pane | null>(null);

export function usePane(): Pane | null {
  return useContext(PaneContext);
}

/** The node a `library/…` path names, or the document a section path lies in. */
export function nodeOfPath(nodes: LibraryNode[] | null, path: string): LibraryNode | null {
  let best: LibraryNode | null = null;
  for (const n of nodes ?? []) {
    if ((path === n.path || path.startsWith(`${n.path}/`)) && (!best || n.path.length > best.path.length)) best = n;
  }
  return best;
}

export type MatterLinks = {
  evidence(id: string): Evidence | undefined;
  /** What a work file is called, by its path under work/. */
  title(path: string): string | null;
  openWork(path: string): void;
};

export const MatterContext = createContext<MatterLinks | null>(null);
