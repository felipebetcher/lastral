import { expect, test } from "bun:test";
import {
  CheckBox,
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  DeletedTextRun,
  Document,
  FootnoteReferenceRun,
  HeadingLevel,
  ImageRun,
  InsertedTextRun,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
} from "docx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import sharp from "sharp";
import type { EngineInput } from "../engine.ts";
import { docxEngine } from "./docx.ts";

async function fixture(): Promise<Uint8Array> {
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#000" } }).png().toBuffer();
  const doc = new Document({
    comments: {
      children: [{ id: 0, author: "Maria Fernandes", date: new Date("2025-03-01T12:00:00Z"), children: [new Paragraph("Confirmar o prazo.")] }],
    },
    footnotes: { 1: { children: [new Paragraph("Conforme o Anexo I.")] } },
    sections: [
      {
        children: [
          new Paragraph({ text: "CONTRATO Nº 014/2024", heading: HeadingLevel.TITLE }),
          new Paragraph({ text: "CLÁUSULA NONA – DA VIGÊNCIA", heading: HeadingLevel.HEADING_2 }),
          new Paragraph({
            children: [
              new TextRun("9.1. O contrato vigorará por "),
              new TextRun({ text: "12 (doze) meses", bold: true }),
              new TextRun(", com aviso de "),
              new DeletedTextRun({ text: "60", id: 1, author: "João Pereira", date: "2025-03-02T10:00:00Z" }),
              new InsertedTextRun({ text: "30", id: 2, author: "João Pereira", date: "2025-03-02T10:00:00Z" }),
              new TextRun(" dias"),
              new FootnoteReferenceRun(1),
              new TextRun("."),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun("O "),
              new CommentRangeStart(0),
              new TextRun({ text: "prazo de aviso", italics: true }),
              new CommentRangeEnd(0),
              new TextRun({ children: [new CommentReference(0)] }),
              new TextRun(" é contado da data do término."),
            ],
          }),
          new Paragraph({ children: [new CheckBox({ checked: true }), new TextRun(" Renovação automática")] }),
          new Paragraph({ children: [new CheckBox({ checked: false }), new TextRun(" Rescisão")] }),
          new Paragraph("Assinatura: ________"),
          new Table({
            rows: [
              new TableRow({ children: [new TableCell({ children: [new Paragraph("Item")] }), new TableCell({ children: [new Paragraph("Valor")] })] }),
              new TableRow({ children: [new TableCell({ children: [new Paragraph("Guindaste | 30t")] }), new TableCell({ children: [new Paragraph("R$ 10.000,00")] })] }),
            ],
          }),
          new Paragraph({ children: [new ImageRun({ type: "png", data: png, transformation: { width: 4, height: 4 } })] }),
        ],
      },
    ],
  });
  const files = unzipSync(new Uint8Array(await Packer.toBuffer(doc)));
  // Make the image a vector format, which the engine stores without asking for a description, so
  // the test never reaches the model.
  for (const path of Object.keys(files).filter((p) => p.startsWith("word/media/"))) {
    files[path.replace(/\.png$/, ".emf")] = files[path]!;
    delete files[path];
  }
  const rels = "word/_rels/document.xml.rels";
  files[rels] = strToU8(strFromU8(files[rels]!).replace(/(media\/[^"]+)\.png/g, "$1.emf"));
  return zipSync(files);
}

test("docx: headings, tracked changes, comments, footnotes, checkboxes, blanks, tables, images", async () => {
  const t = await docxEngine.translate({ bytes: await fixture(), name: "c.docx", ext: "docx", progress: async () => {} } as unknown as EngineInput);
  const blocks = t.markdown.split("\n\n");
  expect(blocks[0]).toBe("# CONTRATO Nº 014/2024");
  expect(blocks[1]).toBe("## CLÁUSULA NONA – DA VIGÊNCIA");
  expect(blocks[2]).toBe(
    '9.1. O contrato vigorará por **12 (doze) meses**, com aviso de <del resp="João Pereira" when="2025-03-02T10:00:00Z">60</del><add resp="João Pereira" when="2025-03-02T10:00:00Z">30</add> dias<note place="bottom" n="1">Conforme o Anexo I.</note>.',
  );
  expect(blocks[3]).toBe('O <seg xml:id="c1">*prazo de aviso*</seg> é contado da data do término.');
  expect(blocks[4]).toBe('<note type="comment" target="#c1" resp="Maria Fernandes" when="2025-03-01T12:00:00.000Z">Confirmar o prazo.</note>');
  expect(blocks[5]).toBe("☒ Renovação automática");
  expect(blocks[6]).toBe("☐ Rescisão");
  expect(blocks[7]).toBe("Assinatura: \\_\\_\\_\\_\\_\\_\\_\\_");
  expect(blocks[8]).toBe("| Item | Valor |\n| --- | --- |\n| Guindaste \\| 30t | R$ 10.000,00 |");
  expect(t.parts).toHaveLength(1);
  expect(t.parts[0]!.name).toMatch(/^[0-9a-f]{12}\.emf$/);
  expect(blocks[9]).toBe(`<figure type="other" facs="files/${t.parts[0]!.name}"><figDesc></figDesc></figure>`);
  expect(blocks).toHaveLength(10);
  expect(t.pages).toBeNull();
  expect(t.pageImages).toEqual([]);
});

test("docx: automatic numbering and bullets", async () => {
  const doc = new Document({
    numbering: {
      config: [
        {
          reference: "clauses",
          levels: [
            { level: 0, format: LevelFormat.DECIMAL, text: "%1." },
            { level: 1, format: LevelFormat.LOWER_LETTER, text: "%2)" },
          ],
        },
      ],
    },
    sections: [
      {
        children: [
          new Paragraph({ text: "Objeto", numbering: { reference: "clauses", level: 0 } }),
          new Paragraph({ text: "locação", numbering: { reference: "clauses", level: 1 } }),
          new Paragraph({ text: "manutenção", numbering: { reference: "clauses", level: 1 } }),
          new Paragraph({ text: "Prazo", numbering: { reference: "clauses", level: 0 } }),
          new Paragraph({ text: "item", bullet: { level: 0 } }),
        ],
      },
    ],
  });
  const bytes = new Uint8Array(await Packer.toBuffer(doc));
  const t = await docxEngine.translate({ bytes, progress: async () => {} } as unknown as EngineInput);
  expect(t.markdown).toBe("1. Objeto\n\na) locação\n\nb) manutenção\n\n2. Prazo\n\n- item");
});
