import { expect, test } from "bun:test";
import { formatGrep, snippet, type Hit } from "./grep-format.ts";
import { pgPattern, toRegExp } from "./grep.ts";

const call = (address: string) => `grep(/multa/i, { in: ${JSON.stringify(address)} })`;
const hit = (path: string, nodeDepth: number, ord: number, lines: number[], titleHit = false): Hit => ({
  segments: path.split("/"),
  nodeDepth,
  ord,
  words: 300,
  titleHit,
  lines: lines.map((n) => ({ n, text: `linha ${n} com multa` })),
});

test("a pruned tree: linear branches on one line, counts per level, ★ on title hits", () => {
  const out = formatGrep(
    [
      hit("Contratos/Contrato A.pdf/Cláusula 9 — Rescisão", 2, 3, [4, 11]),
      hit("Contratos/Contrato C.pdf/Cláusula 9 — Rescisão", 2, 5, [2, 3, 7]),
      hit("Contratos/Contrato C.pdf/Anexo II — Penalidades", 2, 9, [1], true),
      hit("Relatórios/Relatório 2025.pdf/Riscos", 2, 2, [23]),
    ],
    { scope: "library", call },
  );
  expect(out).toBe(
    [
      "library  (7 hits in 4 sections)",
      "├── Contratos  (6)",
      "│   ├── Contrato C.pdf  (4)",
      "│   │   ├── Cláusula 9 — Rescisão  (3 · 300 words)",
      "│   │   │       2: linha 2 com multa",
      "│   │   │       3: linha 3 com multa",
      "│   │   │       7: linha 7 com multa",
      "│   │   └── Anexo II — Penalidades ★  (1 · 300 words)",
      "│   │           1: linha 1 com multa",
      "│   └── Contrato A.pdf/Cláusula 9 — Rescisão  (2 · 300 words)",
      "│           4: linha 4 com multa",
      "│          11: linha 11 com multa",
      "└── Relatórios/Relatório 2025.pdf/Riscos  (1 · 300 words)",
      "       23: linha 23 com multa",
    ].join("\n"),
  );
});

test("over budget, the line lists with the most hits collapse first, with the call that expands them", () => {
  const many = Array.from({ length: 30 }, (_, i) => i + 1);
  const out = formatGrep([hit("Contratos/Contrato A.pdf/Cláusula 9", 2, 1, many), hit("Contratos/Contrato B.pdf/Cláusula 2", 2, 1, [5, 6])], { scope: "library", call, budget: 12 });
  expect(out).toContain(`… 30 lines → grep(/multa/i, { in: "library/Contratos/Contrato A.pdf/Cláusula 9" })`);
  expect(out).toContain("    5: linha 5 com multa");
  expect(out.split("\n").length).toBeLessThanOrEqual(12);
});

test("still over budget, whole branches collapse into their count and call", () => {
  const hits = Array.from({ length: 20 }, (_, i) => hit(`Pasta ${i % 4}/Doc ${i}.pdf/Seção`, 2, 1, [1, 2]));
  const out = formatGrep(hits, { scope: "library", call, budget: 10 });
  expect(out.split("\n").length).toBeLessThanOrEqual(10);
  expect(out).toMatch(/Pasta \d  \(10\)  → grep\(\/multa\/i, \{ in: "library\/Pasta \d" \}\)/);
});

test("a scope narrows the root to the node searched", () => {
  const out = formatGrep([hit("Contratos/Contrato A.pdf/Cláusula 9", 2, 1, [4]), hit("Contratos/Contrato A.pdf/Cláusula 10", 2, 2, [1])], { scope: "library/Contratos/Contrato A.pdf", call });
  expect(out.split("\n")[0]).toBe("library/Contratos/Contrato A.pdf  (2 hits in 2 sections)");
  expect(out).toContain("├── Cláusula 9  (1 · 300 words)");
});

test("a long line is cut around its match", () => {
  const line = `${"a ".repeat(150)}multa de 20%${" b".repeat(150)}`;
  const s = snippet(line, /multa/i);
  expect(s).toContain("multa de 20%");
  expect(s.startsWith("…") && s.endsWith("…")).toBe(true);
  expect(s.length).toBeLessThan(200);
});

test("patterns: strings are literal and case-insensitive; Postgres gets only what means the same there", () => {
  expect(toRegExp("R$ 48.500").test("valor de r$ 48.500,00")).toBe(true);
  expect(toRegExp({ $regexp: "aviso\\b", flags: "i" }).flags).toBe("i");
  expect(pgPattern(/aviso\b/i)).toBe("aviso\\y");
  expect(pgPattern(/dias(?= do término)/)).toBeNull();
});
