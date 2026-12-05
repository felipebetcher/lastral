/**
 * Writes the synthetic demo library (docs/design.md section 11) into data/demo/.
 * Run: bun scripts/demo/generate.ts. Output is deterministic; data/ is gitignored.
 */
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { amendment014, amendment020, contract014, contract020 } from "./documents.ts";
import { draftAmendmentDocx, renewalEml, suppliersXlsx } from "./office.ts";
import { scannedPdf } from "./scan.ts";

const root = join(import.meta.dir, "../../data/demo");

async function write(path: string, bytes: Uint8Array | string) {
  const full = join(root, path);
  await mkdir(dirname(full), { recursive: true });
  await Bun.write(full, bytes);
  console.log(`  ${path}`);
}

await rm(root, { recursive: true, force: true });
console.log(`Gerando arquivos de demonstração em ${root}`);

await write("library/Contratos/Contrato 014-2024 Fornecedor B.pdf", await scannedPdf(contract014));
await write("library/Contratos/Contrato 020-2024 Fornecedor D.pdf", await scannedPdf(contract020));
await write("library/Aditivos/1º Aditivo Contrato 020-2024.pdf", await scannedPdf(amendment020));
await write("library/Cadastro/Fornecedores.xlsx", suppliersXlsx());
await write("library/E-mails/Re Renovação contrato 014.eml", renewalEml("Minuta 2º aditivo 014.docx", await draftAmendmentDocx()));
await write(
  "library/Notas/Signatário do Contrato 014.md",
  "O nome incerto do signatário do Fornecedor B na página 7 do Contrato 014/2024 é João Pereira, sócio-administrador. Confirmado com ele por telefone em 03/12/2026.\n",
);
// Held back: added during the demo's second run to show a stale result being refreshed.
await write("held-back/Aditivos/2º Aditivo Contrato 014-2024.pdf", await scannedPdf(amendment014));
