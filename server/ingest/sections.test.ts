import { describe, expect, test } from "bun:test";
import { deriveSections } from "./sections.ts";

const contract = `<facsimile><graphic url="files/9f2c1ab07e44.pdf" mimeType="application/pdf"/></facsimile>

<pb n="1" facs="files/a1b2c3d4e5f6.pdf"/>

<figure type="logo" facs="files/3e4f5a6b7c8d.png"><figDesc>logotipo "Construtora Alfa"</figDesc></figure>

# CONTRATO DE LOCAÇÃO DE EQUIPAMENTOS Nº 014/2024

Pelo presente instrumento particular, de um lado **CONSTRUTORA ALFA LTDA.**, …

## CLÁUSULA PRIMEIRA – DO OBJETO

1.1. Locação dos equipamentos descritos no Anexo I, …

<pb n="4" facs="files/b2c3d4e5f6a7.pdf"/>

<fw type="header">Contrato nº 014/2024 – fls. 4</fw>

## CLÁUSULA NONA – DA VIGÊNCIA E RENOVAÇÃO

9.1. O presente contrato vigorará por 12 (doze) meses a contar de 01/04/2024, renovando-se automaticamente por iguais períodos, salvo manifestação em contrário de qualquer das partes com antecedência mínima de 30 (trinta) dias do término da vigência.

<pb n="7" facs="files/c3d4e5f6a7b8.pdf"/>

<figure type="signature" facs="files/7c1e5a90d2b3.png"><figDesc>assinatura manuscrita</figDesc></figure>

**FORNECEDOR B LOCAÇÕES LTDA.** – João <unclear cert="low">Pereira</unclear>, Sócio-administrador
`;

describe("deriveSections", () => {
  test("design contract example: the sole H1 is absorbed", () => {
    const s = deriveSections(contract, "Contrato 014-2024 Fornecedor B.pdf");
    expect(s.map((x) => x.titlePath)).toEqual([[], ["CLÁUSULA PRIMEIRA – DO OBJETO"], ["CLÁUSULA NONA – DA VIGÊNCIA E RENOVAÇÃO"]]);
    expect(s.map((x) => [x.ord, x.depth, x.title])).toEqual([
      [0, 0, "Contrato 014-2024 Fornecedor B.pdf"],
      [1, 1, "CLÁUSULA PRIMEIRA – DO OBJETO"],
      [2, 1, "CLÁUSULA NONA – DA VIGÊNCIA E RENOVAÇÃO"],
    ]);
    const doc = s[0]!;
    expect(doc.text.split("\n")[0]).toBe('<facsimile><graphic url="files/9f2c1ab07e44.pdf" mimeType="application/pdf"/></facsimile>');
    expect(doc.text).toContain("# CONTRATO DE LOCAÇÃO DE EQUIPAMENTOS Nº 014/2024");
    expect(doc.text).toContain("Pelo presente instrumento particular");
    expect(doc.pages).toEqual([1]);
    // The first clause starts on page 1 and holds the break to page 4; its fw is gone.
    expect(s[1]!.pages).toEqual([1, 4]);
    expect(s[1]!.text).toBe('1.1. Locação dos equipamentos descritos no Anexo I, …\n\n<pb n="4" facs="files/b2c3d4e5f6a7.pdf"/>');
    expect(s[2]!.pages).toEqual([4, 7]);
    expect(s[2]!.text).toStartWith("9.1. O presente contrato vigorará");
    expect(s[2]!.text).toEndWith("Sócio-administrador");
    expect(s[1]!.words).toBe(9);
  });

  test("XLSX-shaped transcription: two sheets are two top-level sections", () => {
    const t = `<facsimile><graphic url="files/aaaaaaaaaaaa.xlsx" mimeType="x"/></facsimile>

# Ativos

| Fornecedor | Contrato |
| --- | --- |
| B | 014/2024 |

# Inativos

| Fornecedor | Contrato |
| --- | --- |
| C | 017/2024 |
`;
    const s = deriveSections(t, "Fornecedores.xlsx");
    expect(s.map((x) => x.titlePath)).toEqual([[], ["Ativos"], ["Inativos"]]);
    expect(s[0]!.words).toBe(0);
    expect(s[0]!.pages).toEqual([]);
    expect(s[1]!.text).toBe("| Fornecedor | Contrato |\n| --- | --- |\n| B | 014/2024 |");
  });

  test("duplicates, nesting, title cleanup and escapes", () => {
    const t = `<facsimile/>

Preâmbulo com campo \\_\\_\\_\\_ em branco.

# Parte **A**/B

## Observações

um

## Observações

dois

### Item \`x\` e [link](http://x)

## Observações

três

# Parte C

## Observações
`;
    const s = deriveSections(t, "doc.docx");
    expect(s.map((x) => x.titlePath)).toEqual([
      [],
      ["Parte A∕B"],
      ["Parte A∕B", "Observações"],
      ["Parte A∕B", "Observações (2)"],
      ["Parte A∕B", "Observações (2)", "Item x e link"],
      ["Parte A∕B", "Observações (3)"],
      ["Parte C"],
      ["Parte C", "Observações"],
    ]);
    expect(s[0]!.text).toBe("<facsimile/>\n\nPreâmbulo com campo ____ em branco.");
    expect(s[0]!.words).toBe(6);
    expect(s[4]!.depth).toBe(3);
    expect(s[7]!.text).toBe("");
  });

  test("headings in fenced code and HTML blocks are text", () => {
    const t = `<facsimile/>

## Real

\`\`\`
# not a heading
\`\`\`

<div>
# not either
</div>

<pb n="2" facs="files/x.pdf"/>
## also inside the pb's html block

## Second
`;
    const s = deriveSections(t, "n.md");
    expect(s.map((x) => x.title)).toEqual(["n.md", "Real", "Second"]);
    expect(s[1]!.text).toContain("# not a heading");
    expect(s[1]!.text).toContain("# not either");
    expect(s[1]!.pages).toEqual([2]);
    expect(s[2]!.pages).toEqual([2]);
  });

  test("an H1 that is not the first heading is not absorbed", () => {
    const s = deriveSections("<facsimile/>\n\n## Intro\n\n# Title\n\ntext", "d");
    expect(s.map((x) => x.titlePath)).toEqual([[], ["Intro"], ["Title"]]);
  });
});
