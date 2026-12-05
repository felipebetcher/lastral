// The shapes the HTTP API returns (docs/design.md, section 9). The web app imports this file.

export type Person = { id: number; name: string; email: string; isAdmin: boolean };
export type Level = "read" | "edit" | "manage";

export type IngestStatus = {
  state: "queued" | "running" | "done" | "failed";
  step: string;
  detail: string | null;
  error: string | null;
};

export type LibraryNode = {
  id: number;
  parent: number | null;
  name: string;
  kind: "folder" | "document";
  /** "Contratos/Contrato 014-2024 Fornecedor B.pdf", without "library/". */
  path: string;
  /** The person's effective level on this node. */
  level: Level;
  version: { n: number; hash: string; ext: string; mime: string; size: number; createdAt: string; createdBy: string | null } | null;
  ingest: IngestStatus | null;
  createdAt: string;
};

export type Grant = {
  person: number;
  level: Level;
  node: number;
  nodePath: string;
  inherited: boolean;
  grantedBy: string | null;
  grantedAt: string;
};

export type View =
  | { kind: "pages"; file: string; pages: { n: number; image: string }[] }
  | { kind: "docx"; file: string }
  | { kind: "sheet"; file: string; sheets: { name: string; rows: string[][] }[] }
  | { kind: "email"; file: string; headers: { name: string; value: string }[]; body: string; attachments: { id: number; name: string }[] }
  | { kind: "markdown"; file: string; text: string };

export type MatterItem = { id: number; title: string; updatedAt: string; running: boolean };

export type Message = {
  id: number;
  seq: number;
  role: "person" | "agent" | "notice";
  text: string;
  author: string | null;
  turn: number | null;
  createdAt: string;
  mentions: { file: number; version: number }[];
};

/** A call of the agent as a person sees it: its title, the tools it used and the documents it read (never its code). */
export type Step = { id: number; turn: number; task: string | null; seq: number; title: string; tools: string[]; docs: number[]; error: boolean; at: string };

export type WorkFile = {
  id: number;
  /** Relative to work/. */
  path: string;
  /** Its newest version's first H1, if it has one. */
  title: string | null;
  rev: number;
  updatedAt: string;
  author: string;
  isResult: boolean;
  stale: { reason: string } | null;
  task: string | null;
};

export type WorkVersion = { file: number; n: number; content: string; author: string; summary: string | null; createdAt: string };

export type Task = {
  id: string;
  title: string;
  status: "queued" | "running" | "done" | "partial" | "failed" | "cancelled";
  folder: string;
  step: string | null;
};

export type Box = [left: number, top: number, width: number, height: number];

export type Evidence = {
  id: string;
  doc: number;
  path: string;
  quote: string;
  pages: number[];
  boxes: { page: number; box: Box }[];
  exact: boolean;
  readable: boolean;
  view: View | null;
};

export type MatterState = {
  matter: MatterItem;
  messages: Message[];
  steps: Step[];
  files: WorkFile[];
  tasks: Task[];
  evidence: Evidence[];
  lastEvent: number;
};

export type MatterEvent =
  | { kind: "message"; message: Message }
  | { kind: "step"; step: Step }
  | { kind: "turn"; turn: number; state: "running" | "done" | "failed"; error?: string }
  | { kind: "file"; file: WorkFile }
  | { kind: "task"; task: Task }
  | { kind: "evidence"; evidence: Evidence }
  /**
   * The agent's message as it streams: `text` is everything written so far in the current model
   * call (it replaces the previous delta; it may restart from "" after a step). Sent live only,
   * without an SSE id; the `message` event carries the final text.
   */
  | { kind: "delta"; turn: number; text: string };

/**
 * What `GET /api/live` sends: one part of the person's view, whole. All three on connect, then a
 * part again each time it changes (it replaces what the screen had).
 */
export type LiveEvent =
  | { kind: "me"; person: Person; org: { slug: string; name: string } }
  | { kind: "library"; nodes: LibraryNode[] }
  | { kind: "matters"; matters: MatterItem[] };
