/** The born-digital demo files: the supplier spreadsheet, the draft amendment and the e-mail carrying it. */
import {
  AlignmentType,
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  DeletedTextRun,
  Document,
  HeadingLevel,
  InsertedTextRun,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import * as XLSX from "xlsx";

const FIXED_ISO = "2026-12-01T17:40:00Z";

/** Zip writers stamp the current time; rezipping with a fixed mtime keeps reruns byte-identical. */
function normalizeZip(bytes: Uint8Array): Uint8Array {
  const files = unzipSync(bytes);
  // Zip stores local (DOS) time, so build the date from local parts to stay timezone-independent.
  const mtime = new Date(2026, 11, 1, 12, 0, 0);
  const out: Record<string, [Uint8Array, { mtime: Date; level: 6 }]> = {};
  for (const name of Object.keys(files).sort()) {
    let data = files[name]!;
    if (name === "docProps/core.xml") {
      data = strToU8(strFromU8(data).replace(/(<dcterms:(?:created|modified)[^>]*>)[^<]*/g, `$1${FIXED_ISO}`));
    }
    out[name] = [data, { mtime, level: 6 }];
  }
  return zipSync(out);
}

export function suppliersXlsx(): Uint8Array {
  const header = ["Razão social", "CNPJ", "Contrato", "Gestor", "Vigência até"];
  // Local-time dates: SheetJS converts Date objects to serials in local time.
  const sheet = (rows: (string | Date)[][]) => {
    const ws = XLSX.utils.aoa_to_sheet([header, ...rows], { cellDates: true, dateNF: "dd/mm/yyyy" });
    ws["!cols"] = [{ wch: 32 }, { wch: 22 }, { wch: 11 }, { wch: 14 }, { wch: 13 }];
    return ws;
  };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    sheet([
      ["Fornecedor A Ltda.", "22.333.444/0001-55", "011/2024", "Carla Dias", new Date(2027, 2, 31)],
      ["Fornecedor B Locações Ltda.", "55.666.777/0001-88", "014/2024", "Ana Souza", new Date(2027, 2, 31)],
      ["Fornecedor D Equipamentos S.A.", "66.777.888/0001-99", "020/2024", "Ana Souza", new Date(2027, 5, 30)],
    ]),
    "Ativos",
  );
  XLSX.utils.book_append_sheet(
    wb,
    sheet([["Fornecedor C Ltda.", "33.444.555/0001-66", "017/2024", "Carla Dias", new Date(2025, 11, 31)]]),
    "Inativos",
  );
  return normalizeZip(XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }));
}

export async function draftAmendmentDocx(): Promise<Uint8Array> {
  const author = "João Pereira";
  const date = FIXED_ISO;
  const doc = new Document({
    creator: author,
    title: "Minuta 2º aditivo 014",
    comments: {
      children: [
        { id: 0, author, initials: "JP", date: new Date(date), children: [new Paragraph("Conforme conversado por telefone.")] },
      ],
    },
    sections: [
      {
        children: [
          new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("MINUTA – SEGUNDO TERMO ADITIVO AO CONTRATO Nº 014/2024")] }),
          new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("CLÁUSULA PRIMEIRA – DO AVISO PRÉVIO")] }),
          new Paragraph({
            children: [
              new CommentRangeStart(0),
              new TextRun("O prazo de antecedência previsto no item 9.1 do Contrato passa a ser de "),
              new DeletedTextRun({ id: 1, author, date, text: "30 (trinta)" }),
              new InsertedTextRun({ id: 2, author, date, text: "60 (sessenta)" }),
              new TextRun(" dias."),
              new CommentRangeEnd(0),
              new TextRun({ children: [new CommentReference(0)] }),
            ],
          }),
          new Paragraph({ spacing: { before: 480 }, children: [new TextRun("São Paulo, ____ de dezembro de 2026.")] }),
          ...["CONSTRUTORA ALFA LTDA.", "FORNECEDOR B LOCAÇÕES LTDA."].map(
            (party) =>
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 720 },
                children: [new TextRun("____________________"), new TextRun({ text: party, break: 1 })],
              }),
          ),
        ],
      },
    ],
  });
  return normalizeZip(new Uint8Array(await Packer.toBuffer(doc)));
}

const CRLF = "\r\n";
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const word = (text: string) => (/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${b64(strToU8(text))}?=`);

function quotedPrintable(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      let out = "";
      let len = 0;
      const bytes = strToU8(line);
      bytes.forEach((b, i) => {
        const last = i === bytes.length - 1;
        const safe = (b >= 33 && b <= 126 && b !== 61) || (b === 32 && !last);
        const chunk = safe ? String.fromCharCode(b) : `=${b.toString(16).toUpperCase().padStart(2, "0")}`;
        if (len + chunk.length > 75) {
          out += `=${CRLF}`;
          len = 0;
        }
        out += chunk;
        len += chunk.length;
      });
      return out;
    })
    .join(CRLF);
}

export function renewalEml(attachmentName: string, attachment: Uint8Array): Uint8Array {
  const boundary = "----=_lastral_demo_014_boundary";
  const body = [
    "Ana, bom dia.",
    "",
    "Segue a minuta do aditivo alterando o aviso prévio para 60 dias. Assim que vocês aprovarem, enviamos a via assinada.",
    "",
    "Abraço,",
    "João Pereira",
    "Fornecedor B Locações Ltda.",
    "",
    "Em 01/12/2026, Ana Souza escreveu:",
    "> João, precisamos rever o prazo de aviso do contrato 014 antes da renovação de abril.",
    "> ",
    "> Ana Souza",
    "> Jurídico – Construtora Alfa",
  ].join("\n");
  const encodedName = encodeURIComponent(attachmentName);
  const lines = [
    `From: ${word("João Pereira")} <joao@fornecedorb.com.br>`,
    "To: Ana Souza <ana@construtoraalfa.com.br>",
    "Date: Wed, 02 Dec 2026 09:14:00 -0300",
    `Subject: ${word("Re: Renovação contrato 014")}`,
    "Message-ID: <20261202091400.4f1a@fornecedorb.com.br>",
    "In-Reply-To: <20261201165200.9c2e@construtoraalfa.com.br>",
    "References: <20261201165200.9c2e@construtoraalfa.com.br>",
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    "This is a multi-part message in MIME format.",
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    quotedPrintable(body),
    "",
    `--${boundary}`,
    `Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document; name="${word(attachmentName)}"`,
    "Content-Transfer-Encoding: base64",
    `Content-Disposition: attachment; filename="${word(attachmentName)}"; filename*=UTF-8''${encodedName}`,
    "",
    ...(b64(attachment).match(/.{1,76}/g) ?? []),
    "",
    `--${boundary}--`,
    "",
  ];
  return strToU8(lines.join(CRLF));
}
