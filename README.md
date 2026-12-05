# LASTRAL

[English](README.en.md)

Uma base de conhecimento jurídica em que a equipe guarda seus documentos e pergunta ao **Astor**, um assistente de pesquisa que lê, compara e responde citando o trecho exato de cada documento. Feito para o hackathon BLIS II (trilha 1: contratos e aditivos, regra de renovação e aviso prévio por fornecedor, com a citação que sustenta cada conclusão).

## O que faz

- **Base de conhecimento** com pastas, documentos, versões e permissões por pasta ou documento (`ler`, `editar`, `gerenciar`).
- **Leitura fiel dos originais**:
  - PDFs, inclusive escaneados, com assinaturas, carimbos e trechos ilegíveis marcados;
  - DOCX, com alterações controladas e comentários;
  - planilhas;
  - e-mails, com os anexos como documentos;
  - notas em Markdown.
- **Consultas**: cada conversa com o Astor tem seu próprio espaço de trabalho. Respostas extensas viram resultados, como tabelas de revisão com uma linha por contrato, e cada conclusão aponta para uma citação verificada.
- **Fontes à vista**:
  - ao passar o mouse numa citação, aparecem o trecho e o recorte da página;
  - ao clicar, o original abre no ponto grifado.
- **Resultados vivos**: quando entra um documento que afeta um resultado, ele fica "Desatualizado" com o motivo. "Atualizar" refaz só o que mudou e o histórico mostra a diferença.
- **Acesso respeitado**: o Astor lê com os olhos de quem perguntou. O que a pessoa não pode ler não existe para ele, e a resposta diz o que falta sem vazar.

## Como funciona

1. **Base de conhecimento**: os arquivos como as pessoas os trazem.
2. **Transcrição**: uma tradução 1:1 de cada original para Markdown com elementos TEI (página, figura, carimbo, trecho incerto, alteração proposta), feita na entrada com Amazon Textract e motores por formato.
3. **Índice**: seções derivadas dos títulos do próprio documento, para busca e endereçamento (`library/Contratos/Contrato 014-2024 Fornecedor B.pdf/CLÁUSULA NONA – DA VIGÊNCIA E RENOVAÇÃO`).

O Astor roda no Claude Opus 5.5 (Amazon Bedrock) com uma única ferramenta: código TypeScript num sandbox QuickJS, com funções para listar, buscar, ler, citar, escrever resultados e dividir o trabalho em tarefas paralelas. Uma citação só existe se o trecho estiver literalmente no documento.

O contrato completo do sistema (camadas, notação, API, telas, demo) está em [`docs/design.md`](docs/design.md).

## Stack

Bun e TypeScript, Hono na API, React 19 no app, Postgres (um schema por organização), S3, Textract e Claude no Bedrock. A infraestrutura é AWS CDK: ECS Fargate, RDS e CloudFront.

## Rodando localmente

Requisitos: [Bun](https://bun.sh), credenciais AWS em `us-east-1` com acesso a Bedrock, Textract e S3, um Postgres e um bucket S3.

```sh
bun install
cp /caminho/do/seu/.env .env   # AWS_*, DATABASE_URL e BUCKET
bun dev                        # app e API em http://localhost:3000
```

Para criar a organização de demonstração com dados fictícios:

```sh
bun scripts/demo/generate.ts   # gera os documentos em data/demo/
bun run seed                   # cria a organização "demo", as pessoas e envia os documentos
bun run seed --reset           # recomeça a demo do zero
```

Verificações: `bun run check` (tipos) e `bun test`.

## Deploy

```sh
bunx cdk deploy Lastral -c service=true --outputs-file infra/outputs.json
bun scripts/env.ts             # escreve o .env a partir das saídas da stack
```

## Estrutura

```
server/          API (Hono), agente, pipeline de entrada, acesso
  agent/         o Astor: prompt, ferramentas, sandbox, tarefas
  ingest/        motores por formato, Textract, figuras, seções
  library/       base de conhecimento e permissões
  matters/       consultas, resultados, citações
web/             app em React
scripts/         seed e geração dos dados de demonstração
infra/           stack AWS CDK
docs/design.md   o contrato do sistema
```

Os dados de demonstração são fictícios.
