// Builds fixtures/pdf-contrato.pdf: a 2-page image-only "scanned" contract (title, headings,
// running header and page number, a ruled table with a merged cell, a logo, two squiggle
// signatures, handwritten text and a notarial stamp). Run: bun server/ingest/fixtures/pdf-make-fixture.ts
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";

const W = 1240; // A4 at 150 dpi
const H = 1754;
const serif = "Times New Roman, Times, serif";
const hand = "Bradley Hand, Noteworthy, cursive";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function text(x: number, y: number, s: string, size = 26, extra = "") {
  return `<text x="${x}" y="${y}" font-family="${serif}" font-size="${size}" ${extra}>${esc(s)}</text>`;
}

function paragraph(x: number, y: number, lines: string[], size = 26, lead = 38) {
  return lines.map((l, i) => text(x, y + i * lead, l, size)).join("");
}

const page1 = `
<rect width="${W}" height="${H}" fill="#fbfaf6"/>
${text(120, 90, "Contrato nº 014/2024 – fls. 1", 20, 'fill="#555"')}
<g transform="translate(120,130)">
  <circle cx="45" cy="45" r="42" fill="none" stroke="#1d3d6b" stroke-width="6"/>
  <path d="M15 70 L45 18 L75 70 Z" fill="#1d3d6b"/>
  <text x="105" y="58" font-family="Arial, sans-serif" font-weight="bold" font-size="34" fill="#1d3d6b">Construtora Alfa</text>
</g>
${text(170, 320, "CONTRATO DE LOCAÇÃO DE EQUIPAMENTOS Nº 014/2024", 34, 'font-weight="bold"')}
${paragraph(120, 400, [
  "Pelo presente instrumento particular, de um lado CONSTRUTORA ALFA LTDA., inscrita no",
  "CNPJ sob o nº 12.345.678/0001-90, doravante LOCATÁRIA, e de outro FORNECEDOR B",
  "LOCAÇÕES LTDA., doravante LOCADORA, têm entre si justo e contratado o seguinte:",
])}
${text(120, 560, "CLÁUSULA PRIMEIRA – DO OBJETO", 28, 'font-weight="bold"')}
${paragraph(120, 610, [
  "1.1. Locação dos equipamentos descritos no Anexo I, conforme a tabela abaixo, para uso",
  "exclusivo nas obras da LOCATÁRIA. Responsável técnico: ____________________.",
])}
${text(120, 730, "ANEXO I – EQUIPAMENTOS", 24, 'font-weight="bold"')}
<g font-family="${serif}" font-size="24" stroke="#000">
  <rect x="120" y="750" width="1000" height="300" fill="none" stroke-width="2"/>
  <line x1="120" y1="810" x2="1120" y2="810" stroke-width="2"/>
  <line x1="120" y1="870" x2="1120" y2="870"/>
  <line x1="120" y1="930" x2="1120" y2="930"/>
  <line x1="120" y1="990" x2="1120" y2="990"/>
  <line x1="220" y1="750" x2="220" y2="990"/>
  <line x1="680" y1="750" x2="680" y2="1050"/>
  <line x1="820" y1="750" x2="820" y2="1050"/>
  <g stroke="none" fill="#000">
    <text x="140" y="790" font-weight="bold">Item</text>
    <text x="240" y="790" font-weight="bold">Equipamento</text>
    <text x="700" y="790" font-weight="bold">Qtd.</text>
    <text x="840" y="790" font-weight="bold">Valor mensal</text>
    <text x="150" y="850">1</text><text x="240" y="850">Escavadeira hidráulica 20 t</text><text x="730" y="850">2</text><text x="840" y="850">R$ 38.000,00</text>
    <text x="150" y="910">2</text><text x="240" y="910">Retroescavadeira 4x4</text><text x="730" y="910">3</text><text x="840" y="910">R$ 15.500,00</text>
    <text x="150" y="970">3</text><text x="240" y="970">Rolo compactador</text><text x="730" y="970">1</text><text x="840" y="970">R$ 12.300,00</text>
    <text x="140" y="1030" font-weight="bold">Total mensal</text><text x="730" y="1030">6</text><text x="840" y="1030">R$ 142.800,00</text>
  </g>
</g>
${text(120, 1130, "CLÁUSULA SEGUNDA – DO PREÇO", 28, 'font-weight="bold"')}
${paragraph(120, 1180, [
  "2.1. O valor mensal da locação é de R$ 142.800,00 (cento e quarenta e dois mil e",
  "oitocentos reais), pago até o 5º dia útil do mês seguinte ao da utilização.",
  "2.2. O atraso sujeita a LOCATÁRIA a multa de 2% e juros de 1% ao mês *pro rata*.",
])}
${text(600, 1680, "1", 22)}
`;

const squiggle1 = "M0 40 C 20 -10, 40 80, 60 30 S 90 -5, 110 40 S 150 70, 170 20 S 210 10, 230 45 L 260 30";
const squiggle2 = "M0 30 C 15 70, 35 -20, 55 35 S 85 60, 100 10 S 130 -10, 150 50 C 170 80, 200 0, 240 25";

const page2 = `
<rect width="${W}" height="${H}" fill="#f9f8f3"/>
${text(120, 90, "Contrato nº 014/2024 – fls. 2", 20, 'fill="#555"')}
${text(120, 180, "CLÁUSULA NONA – DA VIGÊNCIA E RENOVAÇÃO", 28, 'font-weight="bold"')}
${paragraph(120, 230, [
  "9.1. O presente contrato vigorará por 12 (doze) meses a contar de 01/04/2024,",
  "renovando-se automaticamente por iguais períodos, salvo manifestação em contrário",
  "de qualquer das partes com antecedência mínima de 30 (trinta) dias do término.",
  "9.2. A denúncia será feita por escrito, no endereço indicado no preâmbulo.",
])}
${text(120, 450, "CLÁUSULA DÉCIMA – DO FORO", 28, 'font-weight="bold"')}
${paragraph(120, 500, [
  "10.1. Fica eleito o foro da Comarca de São Paulo para dirimir quaisquer questões.",
])}
<text x="120" y="620" font-family="${hand}" font-size="34" fill="#1a237e">São Paulo, 26 de março de 2024</text>
<g fill="none" stroke="#0d1b5e" stroke-width="3">
  <path transform="translate(150,720)" d="${squiggle1}"/>
  <path transform="translate(700,715)" d="${squiggle2}"/>
</g>
<line x1="120" y1="800" x2="520" y2="800" stroke="#000" stroke-width="2"/>
<line x1="680" y1="800" x2="1080" y2="800" stroke="#000" stroke-width="2"/>
${text(120, 835, "CONSTRUTORA ALFA LTDA.", 22, 'font-weight="bold"')}
${text(120, 865, "Maria Fernandes, Diretora", 22)}
${text(680, 835, "FORNECEDOR B LOCAÇÕES LTDA.", 22, 'font-weight="bold"')}
<text x="680" y="865" font-family="${serif}" font-size="22">João <tspan fill="#9a9a9a" filter="url(#blur)">Pereira</tspan>, Sócio-administrador</text>
<defs><filter id="blur"><feGaussianBlur stdDeviation="1.6"/></filter></defs>
<g transform="translate(700,1000) rotate(-6)" fill="#5b2c83" stroke="#5b2c83">
  <rect x="0" y="0" width="420" height="200" rx="18" fill="none" stroke-width="5"/>
  <rect x="10" y="10" width="400" height="180" rx="12" fill="none" stroke-width="2"/>
  <g stroke="none" font-family="Arial, sans-serif" font-size="20" text-anchor="middle">
    <text x="210" y="48" font-weight="bold" font-size="22">2º TABELIÃO DE NOTAS</text>
    <text x="210" y="74" font-weight="bold" font-size="22">DE SÃO PAULO</text>
    <text x="210" y="108">Reconheço por semelhança as firmas</text>
    <text x="210" y="134">de MARIA FERNANDES e JOÃO PEREIRA.</text>
    <text x="210" y="168">São Paulo, 26/03/2024.</text>
  </g>
</g>
${text(120, 1300, "Testemunhas:", 24)}
<text x="120" y="1360" font-family="${hand}" font-size="30" fill="#222">Carlos Mendes</text>
${text(600, 1680, "2", 22)}
`;

async function scan(svgBody: string): Promise<Uint8Array> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${svgBody}</svg>`;
  // A slight blur and grayscale-ish JPEG make it look like a scan rather than a vector page.
  return new Uint8Array(await sharp(Buffer.from(svg)).blur(0.5).jpeg({ quality: 82 }).toBuffer());
}

const pdf = await PDFDocument.create();
for (const body of [page1, page2]) {
  const jpg = await pdf.embedJpg(await scan(body));
  const page = pdf.addPage([595.28, 841.89]);
  page.drawImage(jpg, { x: 0, y: 0, width: 595.28, height: 841.89 });
}
const out = new URL("./pdf-contrato.pdf", import.meta.url);
await Bun.write(out, await pdf.save());
console.log(out.pathname);
