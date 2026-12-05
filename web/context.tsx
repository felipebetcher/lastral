// What every screen shares: who is signed in, the library as the person sees it, the viewer and the
// line that tells what just happened. A matter adds its own (`MatterLinks`) for its chips.
import { createContext, useContext } from "react";
import type { Evidence, LibraryNode, Person } from "./api.ts";

export type ViewerTarget = { kind: "evidence"; id: string } | { kind: "node"; id: number; quote?: string };

export type App = {
  person: Person;
  org: { slug: string; name: string };
  nodes: LibraryNode[] | null;
  reloadLibrary(): Promise<LibraryNode[]>;
  openViewer(target: ViewerTarget): void;
  notify(text: string, tone?: "neutral" | "danger"): void;
};

export const AppContext = createContext<App | null>(null);

export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error("useApp outside the app");
  return app;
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
  openWork(path: string): void;
};

export const MatterContext = createContext<MatterLinks | null>(null);
