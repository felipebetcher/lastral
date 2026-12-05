/** Text of the scanned demo documents (fictitious). Page breaks are chosen by hand: the demo cites pages. */
import type { Block, ScannedDoc } from "./scan.ts";

const ALFA = "**CONSTRUTORA ALFA LTDA.**, pessoa jurídica de direito privado, inscrita no CNPJ sob o nº 11.222.333/0001-44, com sede na Avenida Paulista, nº 1.500, 12º andar, Bela Vista, São Paulo/SP, CEP 01310-100, neste ato representada por sua Diretora, Maria Fernandes, doravante denominada **LOCATÁRIA**";
const B = "**FORNECEDOR B LOCAÇÕES LTDA.**, inscrita no CNPJ sob o nº 55.666.777/0001-88, com sede na Rua das Indústrias, nº 420, Distrito Industrial, Campinas/SP, CEP 13054-700, neste ato representada por seu Sócio-administrador, João Pereira, doravante denominada **LOCADORA**";
const D = "**FORNECEDOR D EQUIPAMENTOS S.A.**, inscrita no CNPJ sob o nº 66.777.888/0001-99, com sede na Rodovia Anhanguera, km 104, Sumaré/SP, CEP 13181-900, neste ato representada por seu Diretor Comercial, Ricardo Almeida, doravante denominada **LOCADORA**";

const h = (text: string): Block => ({ kind: "heading", text });
const p = (text: string): Block => ({ kind: "para", text });
const center = (text: string): Block => ({ kind: "para", text, align: "center" });
const space = (pt: number): Block => ({ kind: "space", pt });
const stamp = (signers: string, date: string): Block => ({
  kind: "stamp",
  title: "2º TABELIÃO DE NOTAS DE SÃO PAULO",
  body: `Reconheço por semelhança as firmas de ${signers}. ${date}.`,
  angle: -4,
});
const annex = (rows: string[][]): Block[] => [
  { kind: "title", text: "ANEXO I – EQUIPAMENTOS E VALORES" },
  {
    kind: "table",
    columns: [
      { label: "Item", width: 42, align: "center" },
      { label: "Equipamento", width: 210 },
      { label: "Qtd.", width: 50, align: "center" },
      { label: "Valor mensal", width: 110, align: "right" },
    ],
    rows,
  },
];

const ALFA_SIGNER = { name: "Maria Fernandes", caption: "**CONSTRUTORA ALFA LTDA.** – Maria Fernandes, Diretora" };
// "Pereira" is smudged on purpose: the demo resolves the unclear name through a note.
const B_SIGNER_SMUDGED = { name: "João Pereira", caption: "**FORNECEDOR B LOCAÇÕES LTDA.** – João ~~Pereira~~, Sócio-administrador" };
const B_SIGNER = { name: "João Pereira", caption: "**FORNECEDOR B LOCAÇÕES LTDA.** – João Pereira, Sócio-administrador" };
const D_SIGNER = { name: "Ricardo Almeida", caption: "**FORNECEDOR D EQUIPAMENTOS S.A.** – Ricardo Almeida, Diretor Comercial" };

export const contract014: ScannedDoc = {
  seed: "contrato-014",
  header: (n) => `Contrato nº 014/2024 – fls. ${n}`,
  pages: [
    [
      { kind: "logo" },
      { kind: "title", text: "CONTRATO DE LOCAÇÃO DE EQUIPAMENTOS Nº 014/2024" },
      p(`Pelo presente instrumento particular, de um lado ${ALFA}; e, de outro lado, ${B}; têm entre si justo e contratado o presente Contrato de Locação de Equipamentos, que se regerá pelas cláusulas e condições seguintes.`),
      h("CLÁUSULA PRIMEIRA – DO OBJETO"),
      p("1.1. O presente contrato tem por objeto a locação, pela LOCADORA à LOCATÁRIA, dos equipamentos descritos no Anexo I, destinados à execução da obra “Duplicação Rodovia SP-099, Lote 2”."),
      p("1.2. Os equipamentos serão entregues no canteiro de obras da LOCATÁRIA, em perfeitas condições de uso, no prazo de 5 (cinco) dias úteis contados da assinatura deste instrumento."),
      p("1.3. A LOCATÁRIA poderá solicitar, mediante aviso escrito, a substituição de qualquer equipamento que apresente desempenho inferior ao especificado no Anexo I."),
    ],
    [
      h("CLÁUSULA SEGUNDA – DO PREÇO"),
      p("2.1. Pela locação dos equipamentos, a LOCATÁRIA pagará à LOCADORA os valores mensais unitários indicados no Anexo I, multiplicados pelas quantidades ali previstas."),
      p("2.2. Os valores incluem transporte de entrega e retirada, manutenção preventiva e todos os tributos incidentes, não cabendo qualquer acréscimo não previsto neste contrato."),
      h("CLÁUSULA TERCEIRA – DO PAGAMENTO"),
      p("3.1. O pagamento será efetuado até o 10º (décimo) dia útil do mês subsequente ao da utilização, mediante apresentação de nota fiscal e do boletim de medição aprovado pela fiscalização da obra."),
      p("3.2. O atraso no pagamento sujeitará a LOCATÁRIA à multa de 2% (dois por cento) sobre o valor em atraso, acrescida de juros de 1% (um por cento) ao mês, calculados pro rata die."),
      h("CLÁUSULA QUARTA – DO REAJUSTE"),
      p("4.1. Os valores do Anexo I serão reajustados a cada 12 (doze) meses pela variação acumulada do IPCA/IBGE, ou de outro índice que venha a substituí-lo."),
    ],
    [
      h("CLÁUSULA QUINTA – DAS OBRIGAÇÕES DA LOCADORA"),
      p("5.1. Entregar os equipamentos em perfeito estado de funcionamento, acompanhados dos respectivos manuais e certificados de inspeção."),
      p("5.2. Substituir, no prazo de 48 (quarenta e oito) horas, o equipamento que apresentar defeito não decorrente de mau uso, sem ônus para a LOCATÁRIA."),
      h("CLÁUSULA SEXTA – DAS OBRIGAÇÕES DA LOCATÁRIA"),
      p("6.1. Utilizar os equipamentos exclusivamente na obra indicada no item 1.1, por operadores habilitados, observadas as normas de segurança aplicáveis."),
      p("6.2. Comunicar à LOCADORA, por escrito, qualquer avaria, sinistro ou ocorrência que afete os equipamentos, em até 24 (vinte e quatro) horas."),
      h("CLÁUSULA SÉTIMA – DA MANUTENÇÃO"),
      p("7.1. A manutenção preventiva e corretiva dos equipamentos é de responsabilidade da LOCADORA, que a realizará em horários previamente acordados com a fiscalização da obra."),
    ],
    [
      h("CLÁUSULA OITAVA – DO SEGURO"),
      p("8.1. A LOCADORA manterá os equipamentos segurados contra roubo, furto, incêndio e danos materiais durante toda a vigência deste contrato, apresentando a apólice à LOCATÁRIA quando solicitada."),
      h("CLÁUSULA NONA – DA VIGÊNCIA E RENOVAÇÃO"),
      p("9.1. O presente contrato vigorará por 12 (doze) meses a contar de 01/04/2024, renovando-se automaticamente por iguais períodos, salvo manifestação em contrário de qualquer das partes com antecedência mínima de 30 (trinta) dias do término da vigência."),
      p("9.2. A manifestação de que trata o item 9.1 será feita por escrito, no endereço indicado no preâmbulo."),
      h("CLÁUSULA DÉCIMA – DA RESCISÃO"),
      p("10.1. O presente contrato poderá ser rescindido por qualquer das partes em caso de descumprimento de suas cláusulas, mediante notificação escrita com prazo de 15 (quinze) dias para regularização."),
    ],
    [
      h("CLÁUSULA DÉCIMA PRIMEIRA – DA MULTA"),
      p("11.1. A parte que infringir qualquer cláusula deste contrato pagará à outra multa equivalente a 10% (dez por cento) do valor mensal da locação, sem prejuízo das perdas e danos comprovados."),
      h("CLÁUSULA DÉCIMA SEGUNDA – DA CESSÃO"),
      p("12.1. É vedada a cessão ou sublocação, total ou parcial, dos equipamentos ou dos direitos deste contrato sem a prévia anuência por escrito da outra parte."),
      h("CLÁUSULA DÉCIMA TERCEIRA – DO FORO"),
      p("13.1. Fica eleito o Foro da Comarca de São Paulo/SP para dirimir quaisquer controvérsias oriundas deste contrato, com renúncia a qualquer outro, por mais privilegiado que seja."),
    ],
    annex([
      ["1", "Escavadeira hidráulica 20 t", "2", "R$ 38.000,00"],
      ["2", "Rolo compactador", "1", "R$ 12.500,00"],
      ["3", "Caminhão basculante 14 m³", "3", "R$ 21.000,00"],
    ]),
    [
      p("E, por estarem assim justas e contratadas, as partes assinam o presente instrumento em 2 (duas) vias de igual teor e forma."),
      space(10),
      center("São Paulo, 25 de março de 2024."),
      { kind: "signatures", signers: [ALFA_SIGNER, B_SIGNER_SMUDGED] },
      stamp("MARIA FERNANDES e JOÃO PEREIRA", "26/03/2024"),
    ],
  ],
};

export const contract020: ScannedDoc = {
  seed: "contrato-020",
  header: (n) => `Contrato nº 020/2024 – fls. ${n}`,
  pages: [
    [
      { kind: "logo" },
      { kind: "title", text: "CONTRATO DE LOCAÇÃO DE EQUIPAMENTOS Nº 020/2024" },
      p(`Pelo presente instrumento particular, de um lado ${ALFA}; e, de outro lado, ${D}; têm entre si justo e contratado o presente Contrato de Locação de Equipamentos, que se regerá pelas cláusulas e condições seguintes.`),
      h("CLÁUSULA PRIMEIRA – DO OBJETO"),
      p("1.1. O presente contrato tem por objeto a locação, pela LOCADORA à LOCATÁRIA, dos equipamentos descritos no Anexo I, destinados à execução da obra “Duplicação Rodovia SP-099, Lote 3”."),
      p("1.2. Os equipamentos serão entregues no canteiro de obras da LOCATÁRIA no prazo de 10 (dez) dias úteis contados da assinatura deste instrumento."),
    ],
    [
      h("CLÁUSULA SEGUNDA – DO PREÇO"),
      p("2.1. Pela locação, a LOCATÁRIA pagará à LOCADORA os valores mensais unitários indicados no Anexo I, multiplicados pelas quantidades ali previstas."),
      h("CLÁUSULA TERCEIRA – DO PAGAMENTO"),
      p("3.1. O pagamento será efetuado até o 15º (décimo quinto) dia do mês subsequente ao da utilização, mediante apresentação de nota fiscal e do boletim de medição aprovado."),
      h("CLÁUSULA QUARTA – DO REAJUSTE"),
      p("4.1. Os valores do Anexo I serão reajustados anualmente pela variação acumulada do IGP-M/FGV."),
      h("CLÁUSULA QUINTA – DAS OBRIGAÇÕES DA LOCADORA"),
      p("5.1. Entregar e manter os equipamentos em perfeito estado de funcionamento, substituindo-os em até 72 (setenta e duas) horas em caso de defeito não decorrente de mau uso."),
    ],
    [
      h("CLÁUSULA SEXTA – DAS OBRIGAÇÕES DA LOCATÁRIA"),
      p("6.1. Utilizar os equipamentos exclusivamente na obra indicada no item 1.1, por operadores habilitados, e restituí-los ao término da locação no estado em que os recebeu, ressalvado o desgaste natural."),
      h("CLÁUSULA SÉTIMA – DA MANUTENÇÃO E DO SEGURO"),
      p("7.1. A manutenção preventiva e corretiva e o seguro dos equipamentos contra roubo, furto, incêndio e danos materiais são de responsabilidade da LOCADORA."),
      h("CLÁUSULA OITAVA – DA VIGÊNCIA"),
      p("8.1. O presente contrato vigorará por 12 (doze) meses a contar de 01/07/2024, com renovação automática por iguais períodos, salvo denúncia por qualquer das partes com antecedência mínima de 90 (noventa) dias do término da vigência."),
    ],
    [
      h("CLÁUSULA NONA – DA RESCISÃO"),
      p("9.1. O descumprimento de qualquer cláusula autoriza a parte inocente a rescindir o contrato, mediante notificação escrita com prazo de 15 (quinze) dias para regularização."),
      h("CLÁUSULA DÉCIMA – DAS PENALIDADES"),
      p("10.1. A parte que infringir qualquer cláusula deste contrato pagará à outra multa equivalente a 10% (dez por cento) do valor mensal da locação."),
      h("CLÁUSULA DÉCIMA PRIMEIRA – DO FORO"),
      p("11.1. Fica eleito o Foro da Comarca de São Paulo/SP para dirimir quaisquer controvérsias oriundas deste contrato."),
    ],
    annex([
      ["1", "Motoniveladora 140 HP", "1", "R$ 32.000,00"],
      ["2", "Pá carregadeira 2,5 m³", "2", "R$ 24.500,00"],
      ["3", "Guindaste 30 t", "1", "R$ 55.000,00"],
    ]),
    [
      p("E, por estarem assim justas e contratadas, as partes assinam o presente instrumento em 2 (duas) vias de igual teor e forma."),
      space(10),
      center("São Paulo, 27 de junho de 2024."),
      { kind: "signatures", signers: [ALFA_SIGNER, D_SIGNER] },
      stamp("MARIA FERNANDES e RICARDO ALMEIDA", "28/06/2024"),
    ],
  ],
};

export const amendment020: ScannedDoc = {
  seed: "aditivo-020-1",
  header: (n) => `1º Termo Aditivo ao Contrato nº 020/2024 – fls. ${n}`,
  pages: [
    [
      { kind: "logo" },
      { kind: "title", text: "PRIMEIRO TERMO ADITIVO AO CONTRATO Nº 020/2024" },
      p(`Pelo presente instrumento particular, de um lado ${ALFA}; e, de outro lado, ${D}; resolvem celebrar o presente Primeiro Termo Aditivo ao Contrato de Locação de Equipamentos nº 020/2024, firmado em 27/06/2024, mediante as cláusulas seguintes.`),
      h("CLÁUSULA PRIMEIRA – DO OBJETO"),
      p("O presente Termo Aditivo tem por objeto alterar o prazo de antecedência para a denúncia do Contrato, previsto em seu item 8.1."),
      h("CLÁUSULA SEGUNDA – DO AVISO PRÉVIO"),
      p("O prazo de antecedência previsto no item 8.1 do Contrato passa a ser de 45 (quarenta e cinco) dias."),
    ],
    [
      h("CLÁUSULA TERCEIRA – DA RATIFICAÇÃO"),
      p("Ficam ratificadas todas as demais cláusulas e condições do Contrato que não conflitem com o presente Termo Aditivo."),
      space(10),
      center("São Paulo, 10 de março de 2025."),
      { kind: "signatures", signers: [ALFA_SIGNER, D_SIGNER] },
      stamp("MARIA FERNANDES e RICARDO ALMEIDA", "11/03/2025"),
    ],
  ],
};

export const amendment014: ScannedDoc = {
  seed: "aditivo-014-2",
  header: (n) => `2º Termo Aditivo ao Contrato nº 014/2024 – fls. ${n}`,
  pages: [
    [
      { kind: "logo" },
      { kind: "title", text: "SEGUNDO TERMO ADITIVO AO CONTRATO Nº 014/2024" },
      p(`Pelo presente instrumento particular, de um lado ${ALFA}; e, de outro lado, ${B}; resolvem celebrar o presente Segundo Termo Aditivo ao Contrato de Locação de Equipamentos nº 014/2024, firmado em 25/03/2024, mediante as cláusulas seguintes.`),
      h("CLÁUSULA PRIMEIRA – DO AVISO PRÉVIO"),
      p("O prazo de antecedência previsto no item 9.1 do Contrato passa a ser de 60 (sessenta) dias."),
    ],
    [
      h("CLÁUSULA SEGUNDA – DA RATIFICAÇÃO"),
      p("Ficam ratificadas todas as demais cláusulas e condições do Contrato que não conflitem com o presente Termo Aditivo."),
      space(10),
      center("São Paulo, 04 de dezembro de 2026."),
      { kind: "signatures", signers: [ALFA_SIGNER, B_SIGNER] },
      stamp("MARIA FERNANDES e JOÃO PEREIRA", "04/12/2026"),
    ],
  ],
};
