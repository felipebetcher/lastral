import { expect, test } from "bun:test";
import { closestLine, findQuote, locate, pagesOf, type PageWord } from "./quote.ts";

const clause =
  "9.1. O presente contrato vigorará por 12 (doze) meses a contar de 01/04/2024, renovando-se automaticamente por iguais períodos,\nsalvo manifestação em contrário de qualquer das partes com antecedência mínima de 30 (trinta) dias do término da vigência.";

test("a quote matches literally, whitespace aside", () => {
  const q = "renovando-se automaticamente por iguais períodos, salvo   manifestação";
  const span = findQuote(clause, q)!;
  expect(clause.slice(span.start, span.end)).toBe("renovando-se automaticamente por iguais períodos,\nsalvo manifestação");
});

test("Markdown emphasis, tags and typographic dashes do not hide a literal quote", () => {
  const text = "**FORNECEDOR B LOCAÇÕES LTDA.** – João <unclear cert=\"low\">Pereira</unclear>, Sócio-administrador";
  expect(findQuote(text, "FORNECEDOR B LOCAÇÕES LTDA. - João Pereira")).not.toBeNull();
});

test("a paraphrase or a changed number is not found, and the closest line is offered", () => {
  expect(findQuote(clause, "antecedência mínima de 60 (sessenta) dias")).toBeNull();
  expect(findQuote(clause, "renova automaticamente")).toBeNull();
  expect(closestLine(clause, "antecedência mínima de 60 dias")?.n).toBe(2);
});

test("the pages of a quote follow the <pb> before and inside it", () => {
  const text = 'antes\n<pb n="5" facs="files/a.pdf"/>\ndepois do salto';
  expect(pagesOf(text, { start: 0, end: 5 }, [4])).toEqual([4]);
  const span = findQuote(text, "depois do salto")!;
  expect(pagesOf(text, span, [4])).toEqual([5]);
  expect(pagesOf(text, { start: 0, end: text.length }, [4])).toEqual([4, 5]);
});

const page = (text: string, perLine = 6): PageWord[] =>
  text.split(/\s+/).map((w, i) => ({ page: 4, seq: i, text: w, box: [0.1 + (i % perLine) * 0.1, 0.1 + Math.floor(i / perLine) * 0.03, 0.09, 0.02] }));

test("boxes come from the exact word sequence, one per line", () => {
  const words = page("Cláusula 9.1. renovando-se automaticamente por iguais períodos, salvo manifestação em contrário");
  const found = locate(words, "renovando-se automaticamente por iguais períodos, salvo manifestação")!;
  expect(found.exact).toBe(true);
  expect(found.boxes).toHaveLength(2);
  expect(found.boxes[0]!.box[0]).toBeCloseTo(0.3);
  expect(found.boxes[1]!.box[1]).toBeCloseTo(0.13);
});

test("words read differently fall back to an approximate box set, or none", () => {
  const words = page("renovando-se automaticamente p0r iguais períodos salvo manifestação");
  const near = locate(words, "renovando-se automaticamente por iguais períodos, salvo manifestação")!;
  expect(near.exact).toBe(false);
  expect(near.boxes.length).toBeGreaterThan(0);
  expect(locate(words, "multa de vinte por cento sobre o saldo")).toBeNull();
});
