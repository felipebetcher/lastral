import { expect, test } from "bun:test";
import type { Sql } from "../db.ts";
import type { LibNode, Library } from "./library.ts";
import { checkMentions, parseMentions } from "./mentions.ts";

test("mentions are parsed by kind, a label after | dropped", () => {
  expect(parseMentions("Renova [[E12]]; ver [[library/Contratos/Contrato 014.pdf/CLÁUSULA NONA]] e [[work/Renovação.md|tabela]]. [[algo]]").map((m) => m.mention)).toEqual([
    { kind: "evidence", id: 12 },
    { kind: "library", address: "library/Contratos/Contrato 014.pdf/CLÁUSULA NONA" },
    { kind: "work", path: "Renovação.md" },
    null,
  ]);
});

// A library with one folder and one document with one section, and a fake database answering the
// two queries checkMentions makes (evidence ids, work files).
const doc: LibNode = { id: 2, parent: 1, name: "Contrato 014.pdf", kind: "document", path: "Contratos/Contrato 014.pdf", level: "read", hash: "aaaaaaaaaaaa", ext: "pdf", ingest: null };
const folder: LibNode = { id: 1, parent: null, name: "Contratos", kind: "folder", path: "Contratos", level: "read", hash: null, ext: null, ingest: null };
const lib: Library = {
  nodes: [folder, doc],
  byPath: new Map([folder, doc].map((n) => [n.path, n])),
  byId: new Map([folder, doc].map((n) => [n.id, n])),
  children: new Map(),
  sections: async () => [{ id: 1, doc: 2, hash: "aaaaaaaaaaaa", ord: 1, titlePath: ["CLÁUSULA NONA"], depth: 1, title: "CLÁUSULA NONA", text: "", pages: [4], words: 10 }],
};
const db = ((strings: TemplateStringsArray) => {
  const q = strings.join("?");
  if (q.includes("from evidence")) return Promise.resolve([{ id: 12, doc: 2 }, { id: 13, doc: 99 }]);
  if (q.includes("from work_file")) return Promise.resolve([{ id: 7, n: 3 }]);
  return Promise.resolve([]);
}) as unknown as Sql;

test("existing mentions pass and a work file mention becomes a result at its version", async () => {
  const out = await checkMentions({ db, matter: 1, library: async () => lib }, "[[E12]] [[library/Contratos]] [[library/Contratos/Contrato 014.pdf/CLÁUSULA NONA]] [[work/Tabela.md]]");
  expect(out.errors).toEqual([]);
  expect(out.files).toEqual([{ file: 7, version: 3 }]);
  expect(out.evidence).toEqual([12]);
});

test("what does not exist, or the person cannot read, is an error", async () => {
  const out = await checkMentions({ db, matter: 1, library: async () => lib }, "[[E99]] [[E13]] [[library/Aditivos]] [[library/Contratos/Contrato 014.pdf/CLÁUSULA DÉCIMA]] [[nota]]");
  expect(out.errors).toHaveLength(5);
  expect(out.errors[1]).toContain("[[E13]]");
});
