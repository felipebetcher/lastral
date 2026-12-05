import { expect, test } from "bun:test";
import * as XLSX from "xlsx";
import type { EngineInput } from "../engine.ts";
import { readSheetRows, sheetEngine, sheetView } from "./sheet.ts";

function workbook(): Uint8Array {
  const book = XLSX.utils.book_new();
  const ativos = XLSX.utils.aoa_to_sheet(
    [
      [],
      ["Fornecedor", "Contrato", "Início", "Valor"],
      ["Fornecedor B | Locações", "014/2024", new Date(2024, 3, 1), 1234.5],
      ["Fornecedor D\nFilial", "020/2024", new Date(2024, 6, 15), null],
      [],
    ],
    { cellDates: true, dateNF: "dd/mm/yyyy" },
  );
  ativos["D3"]!.z = "#,##0.00";
  XLSX.utils.book_append_sheet(book, ativos, "Ativos");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Fornecedor", "Ativo"], ["C", false]]), "Inativos");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
}

const input = (bytes: Uint8Array, ext: string) => ({ bytes, name: `f.${ext}`, ext, mime: "" }) as EngineInput;

test("sheet: one # per sheet and a GFM table of displayed values", async () => {
  const t = await sheetEngine.translate(input(workbook(), "xlsx"));
  expect(t.markdown).toBe(
    [
      "# Ativos",
      "",
      "| Fornecedor | Contrato | Início | Valor |",
      "| --- | --- | --- | --- |",
      "| Fornecedor B \\| Locações | 014/2024 | 01/04/2024 | 1,234.50 |",
      "| Fornecedor D<br>Filial | 020/2024 | 15/07/2024 |  |",
      "",
      "# Inativos",
      "",
      "| Fornecedor | Ativo |",
      "| --- | --- |",
      "| C | FALSE |",
    ].join("\n"),
  );
  expect(t.pages).toBeNull();
});

test("sheet: typed rows with paging", () => {
  const r = readSheetRows(workbook(), { limit: 1, offset: 1 });
  expect(r.sheets).toEqual(["Ativos", "Inativos"]);
  expect(r.sheet).toBe("Ativos");
  expect(r.columns).toEqual(["Fornecedor", "Contrato", "Início", "Valor"]);
  expect(r.total).toBe(2);
  expect(r.rows).toHaveLength(1);
  const row = r.rows[0]!;
  expect(row.Fornecedor).toBe("Fornecedor D\nFilial");
  expect(row.Valor).toBeNull();
  expect(row["Início"]).toBeInstanceOf(Date);
  expect((row["Início"] as Date).getDate()).toBe(15);
  expect(readSheetRows(workbook(), { sheet: "Inativos" }).rows).toEqual([{ Fornecedor: "C", Ativo: false }]);
  expect(() => readSheetRows(workbook(), { sheet: "Nada" })).toThrow("Ativos, Inativos");
});

test("sheet: view and CSV kept as written", async () => {
  expect(sheetView(workbook())[1]).toEqual({ name: "Inativos", rows: [["Fornecedor", "Ativo"], ["C", "FALSE"]] });
  const csv = new TextEncoder().encode("Fornecedor;Início;Valor\r\nB;01/04/2024;1.234,50\r\n");
  const t = await sheetEngine.translate(input(csv, "csv"));
  expect(t.markdown).toBe("# Sheet1\n\n| Fornecedor | Início | Valor |\n| --- | --- | --- |\n| B | 01/04/2024 | 1.234,50 |");
});
