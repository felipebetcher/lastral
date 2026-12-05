# Busca agêntica sobre documentos: notas de arquitetura

> Resumo da conversa de 05/12/2026. Junta as decisões tomadas, o desenho das ferramentas, o sistema de fontes e as referências pesquisadas.

---

## 1. Objetivo

Permitir que um agente encontre e use informações de um acervo de documentos (PDF, DOCX, etc.) com as mesmas técnicas que agentes de código usam (grep, leitura por trechos, navegação por estrutura, scripts), sem banco vetorial e sem ferramentas superespecializadas. A resposta final precisa mostrar, de forma verificável, de onde veio cada informação.

Escolhas de base:
- **Sandbox próprio, em TypeScript.**
- **Code Mode:** o modelo escreve código que chama uma API tipada, em vez de fazer uma chamada de ferramenta por vez.
- **Primitivas, não fluxos:** o sistema oferece ferramentas pequenas e algumas garantias; o modelo decide como usá-las.

---

## 2. Princípios tirados da pesquisa

| Princípio | De onde vem |
|---|---|
| Busca exata e determinística (achou ou não achou) funciona melhor que embeddings para agentes | Claude Code trocou RAG por busca agêntica (glob/grep/read); estudos "Keyword search is all you need" e "Is Grep All You Need?" |
| Ver a estrutura antes de ler o texto | Sieve (Search/Inspect/Fetch): cartões com títulos das seções reduziram ~50% dos tokens, com acerto maior |
| Manter trechos curtos nos resultados | Sieve: remover os snippets derrubou o acerto em 2,9 a 6,8 pontos |
| Localizar e depois ler a seção inteira, em vez de costurar pedaços | DeepRead: 79,5% contra 69,2% da busca agêntica por chunks |
| A árvore serve para navegar, não para resumir | NavTree: o ganho das árvores vem da navegação; mostrar caminhos raiz → trecho |
| Usar a estrutura nativa (títulos), não agrupamentos artificiais | Comparações com o RAPTOR: nós abstratos inflam cobertura e derrubam precisão |
| Mostrar o sumário de arquivos grandes em vez do conteúdo | Sweep: arquivos grandes como sumário navegável, ~90% menos tokens |
| Primeiro "onde", depois "o quê" | Grep do Claude Code: o modo padrão lista onde há ocorrências; o conteúdo é outro modo |
| Modelos escrevem código melhor do que encadeiam chamadas de ferramenta | Cloudflare Code Mode; Anthropic "Code execution with MCP" / Programmatic Tool Calling |
| Subagentes devolvem referências, não textos grandes | Sistema de pesquisa multiagente da Anthropic |
| A citação é um dado ligado à afirmação, verificável com um clique | Legora (Tabular Review / Editor) |

Limites conhecidos:
- Busca agêntica é mais lenta e gasta mais tokens que RAG.
- Acima de ~10 milhões de tokens de acervo, o BM25 ranqueado superou a busca agêntica ("BM25 Wins at Scale"). Se o acervo crescer muito, vale um pré-filtro ranqueado antes da busca do agente.

---

## 3. Processamento (ingestão)

Pipeline, rodado uma vez por documento:

1. **Converter para Markdown.**
   - Formatos estruturados (DOCX, HTML, EPUB): MarkItDown ou Pandoc.
   - PDF simples: `pymupdf4llm` ou MarkItDown.
   - PDF complexo (tabelas, colunas, escaneado): Docling ou Marker.
   - Corrigir hifenização e quebras de linha; manter tabelas inteiras.
2. **Quebrar pelos títulos numa árvore de nós** (seção 4).
3. **Guardar a origem nos metadados de cada nó:** arquivo original, páginas, bounding boxes. O Docling já fornece `page_no`, `bbox` e `charspan` por item, mas só no JSON; o export em Markdown perde essas informações.
4. **Indexar:** SQLite com uma tabela de nós e um índice FTS5 (texto completo), usado como filtro grosso do grep.
5. **Opcional:** resumos curtos por nó, gerados por LLM. Não são necessários para a navegação.

Cuidados:
- **PDFs sem títulos confiáveis:** a árvore depende da detecção de títulos. Docling ajuda; nos casos ruins, um LLM pode gerar o sumário (é o que o PageIndex faz).
- **Títulos repetidos sob o mesmo pai:** sufixo automático, como `Observações (2)`.
- **Títulos contendo `/`:** escapados na ingestão; o agente nunca vê isso.
- **Os documentos originais não mudam depois de processados,** então links baseados em título não quebram.

---

## 4. Modelo de dados: tudo é nó

Não existe diferença entre arquivo, pasta e seção. Existe **nó**:
- tem um título;
- pode ter texto próprio;
- pode ter filhos.

Pastas, arquivos e títulos (`#`, `##`, …) viram o mesmo tipo de nó na ingestão:

```
nós (id, pai, título, texto, ordem, metadados)
```

Um documento é um nó que, por acaso, tem filhos; uma seção é um nó dentro de outro. O agente não sabe qual é qual, nem precisa.

### Endereços

Um único formato, um caminho com `/`:

```
relatorio-2025
relatorio-2025/Receita
relatorio-2025/Receita/Por região
contratos/Contrato A/Cláusula 9 — Rescisão
notas/riscos
```

- O mesmo endereço vale nas ferramentas (`read("relatorio-2025/Receita")`) e no texto (`[[relatorio-2025/Receita]]`). O agente copia o que viu, sem converter nada.
- O workspace do agente usa o mesmo espaço de nomes que os documentos.
- **Resolução tolerante na entrada:** `[[Por região]]` resolve se for único (ordem: exato → final do caminho → fuzzy, inspirado no lat.md). Se for ambíguo, o erro lista os candidatos.
- **Forma canônica na saída:** ao salvar, o sistema reescreve para o caminho completo.
- Títulos usados como estão, sem slug. Isso evita a divergência entre os slugs do GitHub e do Obsidian.

### Menções e citações no texto

```
[[relatorio-2025/Receita/Por região]]     ← menção a um nó
[[relatorio-2025/Receita|ver receita]]    ← com texto exibido
[[^e7]]                                   ← citação de evidência
```

A ideia vem dos wikilinks do Obsidian e do lat.md, mas sem `#`: tudo é caminho.

---

## 5. Ferramentas (Code Mode, TypeScript)

Cada função devolve um objeto tipado. O texto mostrado abaixo é o que aparece no `console.log`, o que o agente de fato lê. Os formatos imitam `tree`, `cat` e `grep`, que o modelo já conhece do treino.

### `tree`: estrutura

```ts
tree("relatorio-2025", { depth: 2 })
```
```
relatorio-2025 — Relatório Anual 2025  (12.400 palavras)
├── Introdução  (800)
├── Receita  (3.100)
│   ├── Por região  (1.200)
│   └── Por produto  (1.400)
└── Riscos  (2.000)
```

O tamanho de cada nó serve para o agente decidir entre ler inteiro e descer mais um nível.

### `read`: ler um nó

Por padrão, mostra o texto do próprio nó e lista os filhos:

```ts
read("relatorio-2025/Receita")
```
```
# Receita
A receita líquida consolidada atingiu R$ 4,2 bi em 2025,
alta de 12% sobre o ano anterior, puxada principalmente por...

→ filhos:
  Por região  (1.200 palavras)
  Por produto  (1.400 palavras)
```

Com `deep: true`, devolve a subárvore inteira como um texto só (a visão de "arquivo gigante"):

```ts
read("relatorio-2025/Receita", { deep: true })
```
```
# Receita
...
## Por região
...
## Por produto
...
[truncado: faltam 1.900 palavras → read("relatorio-2025/Receita/Por produto", { from: 41 })]
```

- Quando o texto é cortado, o aviso já traz a chamada exata para continuar.
- `lines: [5, 15]` lê um intervalo; as linhas são relativas ao texto daquele nó.

### `grep`: busca em níveis

Detalhes na seção 6.

### `write` / `edit`: workspace

```ts
write("notas/riscos", md)
```
```
notas/riscos criado → 3 filhos: Contratos vencidos, Multas, Pendências
```

O Markdown escrito pelo agente é quebrado em nós pelos títulos, exatamente como os documentos.

```ts
edit("notas/riscos/Multas", { old: "R$ 50 mil", new: "R$ 80 mil" })
```
```
ok — notas/riscos/Multas (1 substituição)
```

Se `old` não for encontrado, volta um erro com o trecho mais parecido.

### `cite`: registrar evidência

```ts
cite("relatorio-2025/Receita/Por região", "a receita líquida do Sudeste cresceu 15%")
```
```
^e7  relatorio-2025/Receita/Por região
     "a receita líquida do Sudeste cresceu 15%"
```

Quando o trecho não existe:
```
erro: trecho não encontrado em relatorio-2025/Receita/Por região
mais parecido (linha 7): "a receita líquida do Sudeste cresceu 14,8%"
```

### `agent`: subagente

```ts
await agent("Levante todas as multas rescisórias nos contratos", { in: "contratos" })
```
```
resumo: 7 contratos com multa; 2 acima de R$ 100 mil (Contrato C e F).
nós criados: notas/multas-contratos
evidências: ^e12 ^e13 ^e14 ^e15 ^e16 ^e17 ^e18
```

O subagente tem as mesmas primitivas e devolve só o resumo e as referências.

### Erros de endereço (valem para todas as ferramentas)

```
erro: "Observações" é ambíguo (3 nós):
  relatorio-2025/Observações
  contratos/Contrato A/Observações
  contratos/Contrato C/Observações
```
```
erro: nó não encontrado. Você quis dizer: relatorio-2025/Receita ?
```

### Execução

- Sandbox próprio com uma ferramenta `run_code`; o módulo com essas funções já vem disponível. É o mesmo padrão do Code Mode do Cloudflare.
- Alternativa na API da Anthropic: Programmatic Tool Calling (ferramentas com `allowed_callers` + code execution). O sandbox próprio é a escolha.
- Para perguntas simples, `grep` e `read` também podem existir como ferramentas diretas.

---

## 6. Grep em níveis

### Formato

O resultado é uma **árvore podada**, não uma lista: só aparecem os caminhos da raiz até os nós com ocorrência, com a contagem acumulada em cada nível.

```ts
grep(/multa/i)
```
```
contratos  (23 ocorrências em 9 nós)
├── Contrato A/Cláusula 9 — Rescisão  (2 · 340 palavras)
│      4: …multa de 20% sobre o valor remanescente…
│     11: …isenta de multa nos casos de força maior…
├── Contrato C  (9)
│   ├── Cláusula 9 — Rescisão  (6 · 520 palavras)
│   │      … 6 linhas → grep(/multa/i, { in: "contratos/Contrato C/Cláusula 9 — Rescisão" })
│   └── Anexo II — Penalidades ★  (3 · 210 palavras)
└── … mais 5 nós com 12 ocorrências → grep(/multa/i, { in: "contratos", depth: 3 })
relatorio-2025/Riscos  (1 · 2.000 palavras)
      23: …provisão para multas contratuais de R$ 3,1 mi…
```

### Regras

1. **Detalhe adaptável a um orçamento.** Se todas as linhas cabem, elas aparecem. Se não cabem, o sistema recolhe primeiro os ramos com mais ocorrências e põe no lugar a contagem e a chamada exata para abrir o ramo. O agente não escolhe modo.
2. **Ramos lineares viram uma linha só** (`Contrato A/Cláusula 9 — Rescisão`).
3. **O tamanho do nó aparece junto**, para o agente decidir entre ver mais linhas e ler o nó inteiro (o "localizar e depois ler" do DeepRead).
4. **Ocorrência no título fica marcada (★):** é um sinal mais forte do que uma menção solta no texto.
5. **Trechos curtos são mantidos** (ablação do Sieve).
6. **Ordem do documento dentro da árvore;** entre documentos, os com mais ocorrências vêm primeiro.
7. **Escopo é qualquer nó:** `in: "contratos/Contrato C"`.
8. **Números de linha relativos ao nó,** compatíveis com `read(path, { lines })`.
9. **Opções:** `titles: true` busca só nos títulos.

### Implementação

Grep em duas etapas, como o ChromaFs da Mintlify:
1. **Filtro grosso:** FTS5 encontra os nós candidatos.
2. **Filtro fino:** a regex exata roda só nesses nós.

### Code Mode

O objeto devolvido é a árvore (`{ path, hits, size, lines, children }`) com um `.flat()` para iterar. Consultas compostas (por exemplo, nós com *multa* **e** *rescisão*) o agente resolve em código, intersectando caminhos. Não é preciso uma linguagem de consulta.

### Fora do grep

**Busca semântica** não entra no grep, porque o grep precisa ser exato e determinístico. Se um dia for necessária, deve ser uma ferramenta separada (`search`) que devolve a mesma árvore podada.

---

## 7. Fontes e evidências

### Registro de evidências

Em vez de escrever "(relatório, p. 13)" no texto, o agente **registra a evidência e cita por ID**:

- `cite(nó, trecho)` verifica na hora que o trecho existe literalmente no nó. Uma alucinação morre antes de chegar à resposta.
- O agente nunca digita página, arquivo ou caminho de origem; tudo vem do registro.
- Cada evidência guarda: nó, trecho, arquivo original, página e bbox. A página e o bbox podem ser obtidos localizando o trecho no PDF original com alinhamento aproximado (ideia do groundmark: Smith-Waterman sobre as posições de cada caractere).
- Os IDs são as referências leves que circulam entre o agente principal e os subagentes.

### Exibição (inspirada na Legora)

- `[[^e7]]` vira um chip na resposta.
- Ao passar o mouse: o trecho destacado, o caminho do nó e a página.
- "Ver no documento" abre o original exatamente no bbox.
- `[[caminho]]` vira link para o nó.
- Um painel de fontes lista só as evidências usadas.

### Regras garantidas pelo sistema (não pelo prompt)

1. **O que o usuário vê é o nó `answer`.** Como o agente chega nele é decisão dele.
2. **Citação só por ID de evidência verificada.** Um `[[^e#]]` inválido ou um `[[caminho]]` que não resolve vira erro já no `write`/`edit`.

### Verificação semântica (opcional)

Um revisor confere se cada evidência de fato sustenta a afirmação, no papel do CitationAgent da Anthropic. Fica em aberto se é uma ferramenta que o agente decide usar ou uma checagem automática no final; é uma decisão de produto.

---

## 8. Resposta final e workspace

- O workspace é parte da mesma árvore de nós: o agente escreve notas, rascunhos e resultados de subagentes onde quiser.
- A resposta é um nó (`answer`), escrito e editado aos poucos com as mesmas ferramentas; a interface mostra esse nó renderizado ao vivo.
- O sistema não impõe fluxo nenhum: planejar, delegar, quantos subagentes usar e como organizar as notas fica a critério do modelo.
- Cruzar muitos documentos com várias perguntas (no estilo Tabular Review) o agente faz sozinho com `agent` + `Promise.all`, sem função dedicada.

---

## 9. Decisões e alternativas descartadas

| Ideia | Decisão | Motivo |
|---|---|---|
| Comentários `<!-- page N -->` no texto | Descartada | Poluem o texto; a origem fica nos metadados e nas evidências |
| Sidecar JSON mapeando linhas para páginas | Absorvida | Os metadados de cada nó cumprem esse papel |
| Arquivos `.md` reais em pastas | Descartada | O modelo de nós cobre isso sem disco |
| Um arquivo gigante por documento | Absorvida | `read(..., { deep: true })` dá essa visão sobre qualquer subárvore |
| Simular sistema de arquivos e bash (ChromaFs, just-bash) | Descartada | Herda as limitações de simular e a manutenção de uma camada falsa; vale só a ideia do grep em duas etapas |
| Distinguir arquivo e seção (`[[doc#Seção]]`) | Descartada | Tudo é nó, endereço só com `/` |
| Função `tabular()` e fluxo fixo de etapas | Descartada | O modelo decide; o sistema dá primitivas e garantias |
| `plan.md` e pastas obrigatórias | Descartada | Mesmo motivo |
| Árvores de resumo por agrupamento (RAPTOR) | Descartada | A estrutura nativa é mais precisa; resumos são opcionais |
| Busca semântica dentro do grep | Descartada | O grep precisa ser exato; semântica vira ferramenta separada, se necessária |
| Banco vetorial | Não usado | Busca exata + navegação estrutural; reavaliar se o acervo passar de ~10M tokens |

---

## 10. Questões em aberto

- Qual orçamento padrão de linhas/tokens no grep, e qual heurística exata de recolhimento.
- Qualidade da detecção de títulos em PDFs ruins: Docling basta, ou é preciso um fallback com LLM?
- Verificação semântica das citações: automática ou sob demanda?
- Manter `[[^e#]]` dentro da sintaxe de wikilink ou separar citação e menção visualmente.
- Origem em formatos sem página (DOCX, HTML): apontar para o nó e o trecho, sem página.
- Se vale gerar resumos por nó para o `tree` e para o topo do acervo.

---

## 11. Referências

**Busca agêntica**
- Is Grep All You Need? How Agent Harnesses Reshape Agentic Search — https://arxiv.org/abs/2605.15184
- Keyword search is all you need — https://arxiv.org/abs/2602.23368v1
- Coding Agents are Effective Long-Context Processors — https://arxiv.org/html/2603.20432
- BM25 Wins at Scale (resumo) — https://dev.to/breachprotocol/a-decades-old-keyword-ranker-beat-the-search-agent-once-the-document-pile-passed-10-million-tokens-30am
- Did Filesystem Tools Kill Vector Search? (LlamaIndex) — https://www.llamaindex.ai/blog/did-filesystem-tools-kill-vector-search
- Why Don't Coding Agents Use RAG to Search Code? — https://labuladong.online/en/interview/agent/coding-agent-rag/
- A better way for coding agents to read files (Sweep) — https://blog.sweep.dev/posts/read-file

**Estrutura e navegação**
- DeepRead (locate-then-read) — https://arxiv.org/pdf/2602.05014
- Sieve: Search, Inspect, Fetch — https://www.alphaxiv.org/abs/2608.02751
- NavTree: Tree Navigation Without LLM Summaries — https://arxiv.org/pdf/2610.06902
- PageIndex — https://github.com/VectifyAI/PageIndex
- RAPTOR — https://arxiv.org/abs/2401.18059
- lat.md — https://github.com/1st1/lat.md
- Obsidian: links internos — https://help.obsidian.md/links
- md-hierarchy — https://pypi.org/project/md-hierarchy/
- LLM Wiki (Karpathy) — https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f

**Sistemas de arquivos virtuais (referência do que foi descartado)**
- Mintlify ChromaFs — https://www.mintlify.com/blog/how-we-built-a-virtual-filesystem-for-our-assistant
- just-bash — https://github.com/vercel-labs/just-bash
- Arize: PostgresFS vs SQL skill — https://arize.com/?p=29159

**Code Mode**
- Cloudflare: Code Mode — https://blog.cloudflare.com/code-mode/
- Anthropic: Code execution with MCP — https://www.anthropic.com/engineering/code-execution-with-mcp
- Anthropic: Programmatic tool calling — https://platform.claude.com/docs/en/agents-and-tools/tool-use/programmatic-tool-calling

**Fontes e citações**
- Legora Tabular Review — https://legora.com/product/tabular-review
- Contrary Research sobre a Legora — https://research.contrary.com/report/legora
- Anthropic: sistema de pesquisa multiagente — https://www.anthropic.com/engineering/multi-agent-research-system
- Claude API: search result blocks (citações) — https://platform.claude.com/docs/en/build-with-claude/search-results
- groundmark (citação → bbox no PDF) — https://pypi.org/project/groundmark/
- Docling: provenance — https://www.mintlify.com/docling-project/docling/concepts/docling-document

**Conversão**
- Docling — https://arxiv.org/abs/2408.09869
- MarkItDown — https://github.com/microsoft/markitdown
- Adobe PDF to Markdown API — https://developer.adobe.com/document-services/docs/overview/pdf-extract-api/howtos/pdf-to-markdown-api
