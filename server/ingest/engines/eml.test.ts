import { expect, test } from "bun:test";
import type { EngineInput } from "../engine.ts";
import { emailView, emlEngine } from "./eml.ts";

const pdf = Buffer.from("%PDF-1.4 minuta").toString("base64");
const eml = `From: =?UTF-8?Q?Jo=C3=A3o_Pereira?= <joao@fornecedorb.com.br>
To: Maria Fernandes <maria@alfa.com.br>
Cc: juridico@alfa.com.br
Date: Mon, 3 Mar 2025 10:15:00 -0300
Subject: =?UTF-8?Q?Re:_Renova=C3=A7=C3=A3o_contrato_014?=
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="b1"

--b1
Content-Type: text/plain; charset=utf-8
Content-Transfer-Encoding: 8bit

Maria,

Segue a minuta do 2º aditivo.
# não é título

Em sex., 28 de fev. de 2025, Maria escreveu:
> Prezado João,
>
> Precisamos renovar o contrato.
>> Mensagem anterior.
> Aguardo.
--b1
Content-Type: application/pdf; name="Minuta 2o aditivo 014.pdf"
Content-Disposition: attachment; filename="Minuta 2o aditivo 014.pdf"
Content-Transfer-Encoding: base64

${pdf}
--b1--
`;

const bytes = new TextEncoder().encode(eml);

test("eml: header blocks, attachments and a quoted body", async () => {
  const t = await emlEngine.translate({ bytes, name: "Re.eml", ext: "eml", mime: "message/rfc822" } as EngineInput);
  expect(t.markdown).toBe(
    [
      "From: João Pereira <joao@fornecedorb.com.br>",
      "",
      "To: Maria Fernandes <maria@alfa.com.br>",
      "",
      "Cc: juridico@alfa.com.br",
      "",
      "Date: Mon, 3 Mar 2025 10:15:00 -0300",
      "",
      "Subject: Re: Renovação contrato 014",
      "",
      "Attachment: Minuta 2o aditivo 014.pdf",
      "",
      "Maria,",
      "",
      "Segue a minuta do 2º aditivo.",
      "\\# não é título",
      "",
      "Em sex., 28 de fev. de 2025, Maria escreveu:",
      "",
      "> Prezado João,",
      ">",
      "> Precisamos renovar o contrato.",
      ">",
      "> > Mensagem anterior.",
      ">",
      "> Aguardo.",
    ].join("\n"),
  );
  expect(t.children).toHaveLength(1);
  expect(t.children[0]!.name).toBe("Minuta 2o aditivo 014.pdf");
  expect(t.children[0]!.mime).toBe("application/pdf");
  expect(new TextDecoder().decode(t.children[0]!.bytes)).toBe("%PDF-1.4 minuta");
});

test("eml: view, and an HTML-only body keeps paragraphs, lists and quotes", async () => {
  const v = await emailView(bytes);
  expect(v.headers.map((h) => h.name)).toEqual(["From", "To", "Cc", "Date", "Subject"]);
  expect(v.attachments).toEqual(["Minuta 2o aditivo 014.pdf"]);
  const html = `From: a@x.com
To: b@x.com
Date: Tue, 4 Mar 2025 09:00:00 -0300
Subject: Lista
Content-Type: text/html; charset=utf-8

<html><body><p>Pontos:</p><ul><li>prazo de 30&nbsp;dias</li><li>multa</li></ul><p>Obrigado.</p><blockquote><p>Texto citado.</p></blockquote></body></html>
`;
  const t = await emlEngine.translate({ bytes: new TextEncoder().encode(html) } as EngineInput);
  expect(t.markdown).not.toContain("Cc:");
  expect(t.markdown).toEndWith("Subject: Lista\n\nPontos:\n\n- prazo de 30 dias\n- multa\n\nObrigado.\n\n> Texto citado.");
});
