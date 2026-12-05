// The PDF engine's Textract mapping, from a real response saved for fixtures/pdf-contrato.pdf
// (`analyze` on that file in S3), plus the local renders. No AWS calls.
import { describe, expect, test } from "bun:test";
import type { Block } from "@aws-sdk/client-textract";
import { PDFDocument } from "pdf-lib";
import { partName } from "./engine.ts";
import { escapeMd, layout, pdfEngine, toMarkdown, type Assets, type Item, type Layout } from "./engines/pdf.ts";
import type { Figure } from "./figures.ts";
import { coloredInk, crop, renderPages } from "./render.ts";
import type { Analysis } from "./textract.ts";

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
const saved: Analysis = await Bun.file(fixture("pdf-contrato.textract.json")).json();
const fresh = (): Analysis => structuredClone(saved);

const textOf = (i: Item) => ("tokens" in i ? i.tokens.map((t) => t.text).join(" ") : "");
const find = (doc: Layout, kind: Item["kind"], starts: string) =>
  doc.pages.flat().find((i) => i.kind === kind && textOf(i).startsWith(starts)) as Item & { id: string };
const word = (a: Analysis, text: string, page = 2) => a.blocks.find((b) => b.BlockType === "WORD" && b.Page === page && b.Text === text)!;

/** Assets as the engine would build them: every table and figure cropped, figures described. */
function assets(doc: Layout, figures: Map<string, Figure> = new Map()): Assets {
  const crops = new Map<string, string>();
  for (const i of doc.pages.flat()) {
    if (i.kind === "table" || i.kind === "figure" || (i.kind === "text" && figures.has(i.id))) crops.set(i.id, `crop-${i.id.slice(0, 4)}.png`);
    if (i.kind === "figure" && !figures.has(i.id)) figures.set(i.id, { type: i.hint ?? "logo", description: 'logotipo "Alfa & Cia" <b>', stamp: null });
  }
  return { facs: ["p1.pdf", "p2.pdf"], crops, figures };
}

describe("layout", () => {
  const doc = layout(saved);

  test("follows Textract's reading order per page", () => {
    expect(doc.pages).toHaveLength(2);
    expect(doc.pages[0]!.map((i) => i.kind)).toEqual([
      "fw", "figure", "text", "heading", "text", "heading", "text", "text", "table", "heading", "text", "text", "fw",
    ]);
  });

  test("a signature goes before the text block it overlaps, once", () => {
    const page2 = doc.pages[1]!;
    const at = page2.findIndex((i) => i.kind === "figure");
    expect(page2.filter((i) => i.kind === "figure")).toHaveLength(1);
    expect(textOf(page2[at + 1]!)).toStartWith("FORNECEDOR B");
  });

  test("a signature inside a figure only marks the figure", () => {
    const a = fresh();
    const figure = a.blocks.find((b) => b.BlockType === "LAYOUT_FIGURE")!;
    const g = figure.Geometry!.BoundingBox!;
    a.blocks.push({
      BlockType: "SIGNATURE",
      Id: "sig-in-figure",
      Page: 1,
      Geometry: { BoundingBox: { Left: g.Left! + 0.01, Top: g.Top! + 0.01, Width: g.Width! / 2, Height: g.Height! / 2 } },
    } as Block);
    const figures = layout(a).pages[0]!.filter((i) => i.kind === "figure");
    expect(figures).toHaveLength(1);
    expect(figures[0]).toMatchObject({ hint: "signature" });
  });

  test("the tilted stamp is flagged and its words are put back in line order", () => {
    const tilted = doc.pages.flat().filter((i) => i.kind === "text" && i.tilted);
    expect(tilted.map(textOf)).toEqual([
      "2° TABELIÃO DE NOTAS DE SÃO PAULO Reconheço por semelhança as firmas de MARIA FERNANDES e JOÃO PEREIRA. São Paulo, 26/03/2024.",
    ]);
  });

  test("every word once, numbered per page in transcription order", () => {
    const total = saved.blocks.filter((b) => b.BlockType === "WORD").length;
    expect(doc.words).toHaveLength(total);
    for (const page of [1, 2]) {
      const seqs = doc.words.filter((w) => w.page === page).map((w) => w.seq);
      expect(seqs).toEqual(seqs.map((_, i) => i));
    }
    expect(doc.words.slice(0, 3).map((w) => w.text)).toEqual(["Contrato", "n°", "014/2024"]);
    for (const w of doc.words) for (const v of w.box) expect(v).toBeWithin(0, 1);
  });
});

describe("toMarkdown", () => {
  const doc = layout(saved);
  const md = toMarkdown(doc, assets(doc));
  const blocks = md.trimEnd().split("\n\n");

  test("pages, headings, running heads", () => {
    expect(blocks[0]).toBe('<pb n="1" facs="files/p1.pdf"/>');
    expect(blocks).toContain('<pb n="2" facs="files/p2.pdf"/>');
    expect(blocks).toContain("# CONTRATO DE LOCAÇÃO DE EQUIPAMENTOS N° 014/2024");
    expect(blocks).toContain("## CLÁUSULA NONA - DA VIGÊNCIA E RENOVAÇÃO");
    expect(blocks).toContain('<fw type="header">Contrato n° 014/2024 - fls. 1</fw>');
    expect(blocks).toContain('<fw type="pageNum">2</fw>');
  });

  test("one block per line, blank line between blocks", () => {
    for (const b of blocks) if (!b.startsWith("<table")) expect(b).not.toContain("\n");
    expect(md).not.toMatch(/\n{3,}/);
  });

  test("tables are HTML with header cells and merges", () => {
    const table = blocks.find((b) => b.startsWith("<table"))!;
    expect(table.split("\n")).toEqual([
      expect.stringMatching(/^<table facs="files\/crop-\w+\.png">$/),
      "<tr><th>Item</th><th>Equipamento</th><th>Qtd.</th><th>Valor mensal</th></tr>",
      "<tr><td>1</td><td>Escavadeira hidráulica 20 t</td><td>2</td><td>R$ 38.000,00</td></tr>",
      "<tr><td>2</td><td>Retroescavadeira 4x4</td><td>3</td><td>R$ 15.500,00</td></tr>",
      "<tr><td>3</td><td>Rolo compactador</td><td>1</td><td>R$ 12.300,00</td></tr>",
      '<tr><td colspan="2">Total mensal</td><td>6</td><td>R$ 142.800,00</td></tr>',
      "</table>",
    ]);
  });

  test("figures with their crop and an escaped description", () => {
    const logo = find(doc, "figure", "");
    expect(blocks).toContain(`<figure type="logo" facs="files/crop-${logo.id.slice(0, 4)}.png"><figDesc>logotipo "Alfa &amp; Cia" &lt;b&gt;</figDesc></figure>`);
    expect(blocks.filter((b) => b.startsWith('<figure type="signature"'))).toHaveLength(1);
  });

  test("numbered clauses in one Textract block become separate paragraphs", () => {
    expect(blocks.some((b) => b.startsWith("9.1. O presente contrato") && b.endsWith("dias do término."))).toBe(true);
    expect(blocks).toContain("9.2. A denúncia será feita por escrito, no endereço indicado no preâmbulo.");
  });

  test("Markdown syntax in the text is escaped", () => {
    expect(blocks).toContain("2.2. O atraso sujeita a LOCATÁRIA a multa de 2% e juros de 1% ao mês \\*pro rata\\*.");
  });

  test("low-confidence words are unclear; punctuation alone is not", () => {
    expect(md).toContain('CNPJ sob o <unclear cert="low">n°</unclear> 12.345.678/0001-90');
    expect(md).not.toContain('<unclear cert="low">-</unclear>');
  });

  test("a text block the model calls a stamp becomes <stamp> with Textract's words", () => {
    const stamp = find(doc, "text", "2° TABELIÃO");
    const out = toMarkdown(doc, assets(doc, new Map([[stamp.id, { type: "other", description: "carimbo", stamp: { type: "notarial", text: "lido pelo modelo" } }]])));
    expect(out).toContain(
      `<stamp type="notarial" facs="files/crop-${stamp.id.slice(0, 4)}.png">2° TABELIÃO DE NOTAS DE SÃO PAULO Reconheço por semelhança as firmas de MARIA FERNANDES e JOÃO PEREIRA. São Paulo, 26/03/2024.</stamp>`,
    );
  });

  test("a figure stamp without Textract text uses the model's reading", () => {
    const figure = find(doc, "figure", "");
    const out = toMarkdown(doc, assets(doc, new Map([[figure.id, { type: "other", description: "carimbo", stamp: { type: "received", text: "RECEBIDO *12/03*" } }]])));
    expect(out).toContain(`<stamp type="received" facs="files/crop-${figure.id.slice(0, 4)}.png">RECEBIDO \\*12/03\\*</stamp>`);
  });

  test("handwriting and adjacent unclear words are merged into one element each", () => {
    const a = fresh();
    for (const t of ["Carlos", "Mendes"]) word(a, t).TextType = "HANDWRITING";
    word(a, "João").Confidence = 40;
    word(a, "Pereira,").Confidence = 50;
    const d = layout(a);
    const out = toMarkdown(d, assets(d));
    expect(out).toContain("Testemunhas: <hi rend=\"handwritten\">Carlos Mendes</hi>");
    expect(out).toContain('LOCAÇÕES LTDA. <unclear cert="low">João Pereira,</unclear> Sócio-administrador');
  });
});

test("checkboxes in table cells", () => {
  const a = fresh();
  const cell = a.blocks.find((b) => b.BlockType === "CELL" && b.RowIndex === 2 && b.ColumnIndex === 3)!;
  a.blocks.push({ BlockType: "SELECTION_ELEMENT", Id: "box-1", Page: 1, SelectionStatus: "SELECTED" } as Block);
  cell.Relationships![0]!.Ids!.unshift("box-1");
  const doc = layout(a);
  expect(toMarkdown(doc, assets(doc))).toContain("<td>☒ 2</td>");
  expect(doc.words).toHaveLength(layout(saved).words.length);
});

describe("escapeMd", () => {
  test.each([
    ["a_b*c", false, "a\\_b\\*c"],
    ["____", false, "\\_\\_\\_\\_"],
    ["[x] <y>", false, "\\[x\\] \\<y\\>"],
    ["# não é título", true, "\\# não é título"],
    ["1. não é lista", true, "1\\. não é lista"],
    ["1.1. cláusula", true, "1.1. cláusula"],
    ["- traço", true, "\\- traço"],
    ["- traço", false, "- traço"],
  ])("%p (start %p)", (input, start, out) => expect(escapeMd(input, start)).toBe(out));
});

describe("renders", async () => {
  const bytes = await Bun.file(fixture("pdf-contrato.pdf")).bytes();
  const pages = await renderPages(bytes, "pdf", "application/pdf");

  test("one single-page PDF and one PNG per page, with stable names", async () => {
    expect(pages).toHaveLength(2);
    for (const p of pages) {
      expect((await PDFDocument.load(p.facs.bytes)).getPageCount()).toBe(1);
      expect(p.png.slice(1, 4)).toEqual(new TextEncoder().encode("PNG"));
    }
    const again = await renderPages(bytes, "pdf", "application/pdf");
    expect(again.map((p) => partName(p.facs.bytes, "pdf"))).toEqual(pages.map((p) => partName(p.facs.bytes, "pdf")));
    expect(again.map((p) => partName(p.png, "png"))).toEqual(pages.map((p) => partName(p.png, "png")));
  });

  test("an image is its own page", async () => {
    const png = await crop(pages[0]!.png, [0, 0, 1, 0.5], 0);
    const [page, ...rest] = await renderPages(png, "png", "image/png");
    expect(rest).toHaveLength(0);
    expect(page!.facs.bytes).toBe(png);
  });

  test("colored ink tells the stamp from black text", async () => {
    const doc = layout(saved);
    expect(await coloredInk(pages[1]!.png, (find(doc, "text", "2° TABELIÃO") as { box: [number, number, number, number] }).box)).toBe(true);
    expect(await coloredInk(pages[1]!.png, (find(doc, "text", "10.1.") as { box: [number, number, number, number] }).box)).toBe(false);
  });
});

test("the engine takes PDFs and scanned images", () => {
  for (const ext of ["pdf", "png", "jpg", "jpeg", "tif", "tiff", "PDF"]) expect(pdfEngine.accepts(ext, "")).toBe(true);
  expect(pdfEngine.accepts("docx", "")).toBe(false);
});
