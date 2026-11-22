# Radar de Licitações SisnacMed

Painel web que lê as licitações abertas no Portal Nacional de Contratações Públicas (PNCP), identifica as que interessam aos sete segmentos de negócio da SisnacMed e entrega à equipe comercial uma lista priorizada, com a nota de aderência explicada, o edital original para leitura e um assistente de IA que resume o edital e responde perguntas com citação da página.

> **Para quem vai instalar:** o passo a passo completo de instalação, do fork à primeira coleta, está em [docs/ENTREGA-TI.md](docs/ENTREGA-TI.md). Este README explica o produto, a arquitetura e o algoritmo.

## Sumário

1. [Objetivo e escopo](#1-objetivo-e-escopo)
2. [Funcionalidades](#2-funcionalidades)
3. [Arquitetura](#3-arquitetura)
4. [Fluxo de coleta](#4-fluxo-de-coleta)
5. [Algoritmo de Inteligência Artificial Neuro-Simbólica](#5-algoritmo-de-inteligência-artificial-neuro-simbólica)
6. [Motor de regras (modo alternativo)](#6-motor-de-regras-modo-alternativo)
7. [Leitura dos anexos com IA](#7-leitura-dos-anexos-com-ia)
8. [Modelo de dados](#8-modelo-de-dados)
9. [Rotas da API](#9-rotas-da-api)
10. [Variáveis de ambiente](#10-variáveis-de-ambiente)
11. [Instalação local](#11-instalação-local)
12. [Banco de dados: scripts em ordem](#12-banco-de-dados-scripts-em-ordem)
13. [Deploy](#13-deploy)
14. [Operação](#14-operação)
15. [Testes e verificações](#15-testes-e-verificações)
16. [Segurança](#16-segurança)
17. [Limitações conhecidas](#17-limitações-conhecidas)
18. [Estrutura de pastas](#18-estrutura-de-pastas)

---

## 1. Objetivo e escopo

A equipe comercial da SisnacMed procura editais públicos de equipamentos e insumos hospitalares. A busca manual por palavra-chave em portais é lenta e deixa passar editais que descrevem o produto com outras palavras. O Radar automatiza essa busca: lê todas as contratações com proposta aberta no PNCP, classifica cada uma contra os sete segmentos e grava apenas as que têm aderência suficiente.

**Segmentos cobertos** (id usado no código e no banco entre parênteses):

| Segmento | id | O que a SisnacMed vende |
|---|---|---|
| Cozinha Hospitalar | `cozinha` | Carros térmicos, distribuição e manutenção de temperatura de refeições (linha Burlodge), louças hospitalares |
| Dispensários Eletrônicos | `dispensarios` | Dispensários automatizados de medicamentos e materiais, rastreabilidade |
| Enfermagem | `enfermagem` | Localizador de veias (Easy Vein), triturador de comprimidos (Easy Crusher) |
| Infusões | `infusoes` | Linha Kapsam para infusão, quimioterapia e nutrição parenteral |
| Unitarizadora | `unitarizadora` | Máquinas de unitarização e fracionamento de medicamentos (fabricação própria) |
| Insumos | `insumos` | Materiais e insumos para farmácia e logística hospitalar |
| RSS Ambiental | `rss` | Equipamentos de tratamento de resíduos de serviço de saúde no local (linha Celitron) |

**Fora do escopo:** login e perfis de usuário (o painel é público por decisão de negócio), envio de propostas, acompanhamento de resultado de pregão, outras fontes além do PNCP.

## 2. Funcionalidades

| Tela | Rota | Função |
|---|---|---|
| Visão geral | `/` | Indicadores, gráfico por segmento e faixa de aderência, agenda de encerramentos, mapa por estado e lista dos editais de maior aderência |
| Oportunidades | `/oportunidades` | Lista de todos os editais gravados, da maior para a menor aderência, com filtros de texto, região, UF, segmento, status de triagem e prazo de encerramento |
| Detalhe do edital | `/oportunidades/[id]` | Dados do PNCP, nota e explicação por segmento, triagem, arquivos publicados, leitor do PDF/DOCX original com os termos marcados, busca no documento, resumo e perguntas com IA |
| Triagem | `/triagem` | Quadro com quatro colunas (Novas, Em análise, Aprovadas, Descartadas). O descarte pede motivo |
| Mapa de termos | `/inteligencia` | Cadastro, importação (CSV, XLSX, TXT, PDF), ativação e exclusão do vocabulário por segmento. Botão **Recalcular aderência** |
| Conectores | `/conectores` | Estado do PNCP, do banco e da IA, histórico de coletas e botão de coleta manual |
| Settings | `/settings` | Links de acesso (GitHub, Supabase, Vercel) e a metodologia do Radar |

## 3. Arquitetura

```
                    ┌──────────────────────────────┐
  Vercel Cron  ───► │  Next.js 16 (App Router)     │ ───► PNCP (API pública de consulta)
  (segunda 6h)      │  Páginas React + rotas /api  │ ───► API do Claude (Anthropic)
  Navegador    ───► │  Node.js 22, hospedado na    │
                    │  Vercel                      │ ───► Supabase (PostgreSQL + pgvector + Storage)
                    └──────────────────────────────┘
```

| Camada | Tecnologia | Papel |
|---|---|---|
| Interface e API | Next.js 16, React 19, TypeScript 5.9 | Telas e rotas de API no mesmo projeto. Gráficos com Recharts, ícones com lucide-react |
| Leitor de documentos | pdfjs-dist 4.10 (PDF), mammoth (DOCX) | Mostra o edital original no navegador, com termos marcados |
| Hospedagem | Vercel | Deploy automático a cada merge na `main`, preview a cada pull request, Vercel Cron para a coleta semanal |
| Banco | Supabase (PostgreSQL 15+, extensões `pgcrypto` e `vector`) | Licitações, segmentos, vocabulário, avaliações, itens, documentos e histórico de coletas |
| Arquivos | Supabase Storage, bucket privado `licitacoes` | Cópia dos anexos baixados do PNCP para leitura pela IA |
| IA | API do Claude (Anthropic) | Leitura semântica dos editais (Claude Haiku 5.5) e leitura dos anexos (Claude Opus 5.5) |
| Fonte de dados | PNCP | Contratações com proposta aberta, itens e arquivos de cada compra. Rotas verificadas em [docs/PNCP.md](docs/PNCP.md) |

O navegador nunca fala direto com o Supabase nem com a Anthropic. Todas as chaves ficam nas variáveis de ambiente do servidor, e o banco é acessado só pelas rotas `/api`, com a chave `service_role`.

## 4. Fluxo de coleta

A coleta roda **uma vez por semana, toda segunda-feira às 6h (horário de Brasília)**, configurada em `vercel.json` (`0 9 * * 1`, em UTC). Também pode ser disparada pelo botão **Sincronizar agora** em Conectores.

### 4.1 O que é lido

- **Rota:** `GET https://pncp.gov.br/api/consulta/v1/contratacoes/proposta`, 50 registros por página.
- **Janela:** editais com encerramento de proposta nos próximos **15 dias** (`SEARCH_HORIZON_DAYS`).
- **Modalidades:** 6 Pregão eletrônico, 8 Dispensa, 4 Concorrência eletrônica, 7 Pregão presencial e 5 Concorrência presencial. Credenciamento fica de fora, porque quase sempre é contratação de serviço.
- **Ordem:** da última página para a primeira, para priorizar as publicações mais recentes.
- **Ritmo:** uma página por vez, com pausa de 1,2 s, e até 4 tentativas por página quando o PNCP responde HTTP 429 (limite de consultas) ou 5xx, respeitando o cabeçalho `Retry-After`.

### 4.2 Lotes encadeados

Uma função na Vercel tem limite de 300 s. A varredura completa do PNCP passa disso, então a coleta é dividida em **lotes**:

1. O Vercel Cron chama `GET /api/scheduled/ingestion` (sem parâmetro `lote`). Isso inicia uma varredura nova.
2. Cada lote lê páginas do PNCP por cerca de 2 minutos, classifica o que leu e grava.
3. O ponto de parada (página atual de cada modalidade) fica em `conectores_fonte.config_json.cursors`.
4. Se a varredura não terminou, o lote chama o próximo (`/api/scheduled/ingestion?lote=N+1`) depois de 20 s, autenticado com o mesmo `CRON_SECRET`.
5. A cadeia termina quando todas as modalidades foram lidas ou ao atingir `RADAR_MAX_LOTES` (padrão 40). O último lote recalcula a base.

Se um lote falha (PNCP fora do ar, por exemplo), o próximo lote tenta de novo, dentro do mesmo teto. Uma varredura que não termina em 7 dias recomeça do zero. Só pode existir uma coleta em execução por vez (índice único em `sync_runs`).

### 4.3 Corte de gravação

Só entra na base o edital com **nota final maior ou igual a 50** (`RADAR_CORTE_MINIMO`) e decisão diferente de "descartar". Editais abaixo do corte não são gravados. Os que já estão na base mantêm o status de triagem quando reaparecem numa coleta.

## 5. Algoritmo de Inteligência Artificial Neuro-Simbólica

O motor principal do Radar combina duas formas de raciocínio:

- **Camada neural (semântica):** um modelo de linguagem lê o edital e julga, pelo sentido, se ele compra o que um segmento vende. Ela entende sinônimos, descrições indiretas e nomes comerciais, que uma busca por palavra exata não pega.
- **Camada simbólica (regras explícitas):** o vocabulário controlado do Mapa de termos, editado pela equipe comercial, reforça a nota quando o produto aparece escrito e derruba a nota quando aparece uma armadilha conhecida.

A ideia central: **o sentido decide a entrada; a palavra exata só reforça ou veta.** Um edital de "carrinho fechado para levar dietas aos leitos" entra no segmento Cozinha mesmo sem a expressão "carro térmico". Um edital de "serviço de refeição pronta" não entra, mesmo contendo a palavra "refeição".

Código: `lib/server/neuro/` (`semantic.ts`, `score.ts`, `ingest.ts`, `segment-profiles.ts`, `embeddings.ts`), chamado por `lib/server/ingestion.ts`.

### 5.1 Visão geral do pipeline

```
PNCP ──► 1. Pré-filtro ──► 2. Leitura semântica ──► 3. Zona cinzenta ──► 4. Camada simbólica ──► 5. Decisão ──► 6. Gravação
         (sem custo)       (Claude, nota 0 a 1      (baixa os itens      (âncora, contexto,      (relevante,    (corte >= 50
                            por segmento)            e relê)              exclusão)               revisar,       e explicação)
                                                                                                  descartar)
```

### 5.2 Etapa 1: pré-filtro

Antes de gastar IA, cada edital passa por um filtro barato, sem modelo (`passesHealthGate` em `lib/server/cascade/context-triage.ts`). Segue para a leitura semântica o edital que:

- tem prazo de proposta ainda aberto, **e**
- mostra algum sinal da área da saúde no objeto (hospital, saúde, UBS, UPA, farmácia, medicamento, enfermagem, leito, esterilização, infusão, resíduo, nutrição, dieta, refeição, laboratório e outros), **ou** já contém um termo âncora do Mapa de termos.

A lista é larga de propósito: mandar um edital a mais para a IA custa centavos; cortar um edital bom significa perder uma venda. Obras, combustível, material de escritório e similares param aqui.

Por lote, a leitura de páginas do PNCP para quando já há 600 editais da saúde com prazo aberto (`RADAR_NEURO_POR_LOTE`); o restante fica para o lote seguinte.

### 5.3 Etapa 2: leitura semântica (camada neural)

Cada edital é lido pelo **Claude Haiku 5.5** (`RADAR_SEMANTICA_MODELO`), em grupos de 30 editais por chamada, até 6 chamadas em paralelo.

**O que o modelo recebe:**

1. **Perfis semânticos dos 7 segmentos.** Cada perfil tem duas listas:
   - *positivos*: o que o segmento compra, descrito em linguagem natural (missão no hospital, como o produto aparece em editais, nomes de equipamentos e modelos, narrativa de cada termo).
   - *negativos*: armadilhas, ou seja, o que parece mas não é do ramo (por exemplo, para RSS: "serviço terceirizado de coleta e destinação final de resíduos", porque a SisnacMed vende o equipamento de tratamento, não o serviço de coleta).

   Os perfis vêm de duas fontes, somadas sem repetição (`buildProfiles`):
   - **319 contextos fixos** em `lib/server/neuro/segment-profiles.ts`, escritos com a equipe comercial (cozinha 58, infusões 51, enfermagem 50, dispensários 46, unitarizadora 43, RSS 36, insumos 35).
   - **Todos os termos ativos do Mapa de termos**, no formato "TERMO: observação/narrativa", lidos do banco a cada coleta. Termos de exclusão viram negativos; âncoras e contextos viram positivos. Assim, quando a equipe cadastra um termo novo, a leitura semântica passa a considerá-lo na coleta seguinte, sem mudança de código.

2. **Uma rubrica fixa de calibração**, para que a nota tenha o mesmo significado em todas as leituras:

   | Aderência | Significado |
   |---|---|
   | 0,90 a 1,00 | O edital compra claramente o produto central do segmento |
   | 0,70 a 0,85 | Compra o produto do segmento entre outros itens, ou lote de equipamentos com o produto explícito |
   | 0,55 a 0,65 | Provável: descrição genérica de equipamentos/insumos hospitalares compatível, itens não detalhados |
   | 0,30 a 0,50 | Possível, sinal fraco (ambiente hospitalar compatível, sem indicação do produto) |
   | abaixo de 0,30 | Não é do segmento (não é listado) |

   Se o edital cai numa armadilha do segmento, a aderência a esse segmento fica em no máximo 0,20. A instrução pede que o modelo seja conservador: a maioria dos editais públicos não é do ramo.

3. **O texto do edital**: objeto da compra e informação complementar do PNCP (até 2.500 caracteres), marcado como dado e não como instrução, para evitar que um texto de edital altere o comportamento do modelo.

**O que o modelo devolve**, por uma ferramenta estruturada (`registrar_aderencia`): para cada edital, a lista de segmentos com aderência de 0 a 1 e um **motivo** em uma frase. A resposta é validada (`parseSemantic`): ids desconhecidos, segmentos fora da lista e números inválidos são descartados, e os valores são limitados entre 0 e 1.

**Custo e reaproveitamento:**
- Os perfis vão no prompt de sistema com cache de prompt: a primeira chamada da coleta grava o cache e as seguintes pagam cerca de 10% do custo dessa parte.
- O veredito fica gravado com o edital. Se o mesmo edital volta numa coleta posterior, o veredito anterior é reaproveitado e o edital não é lido de novo.
- Falhas da API não derrubam a coleta: depois de 4 falhas o motor para de chamar a IA naquele lote e segue com o que tem (ver 5.7).

### 5.4 Etapa 3: zona cinzenta e leitura dos itens

Muitos editais têm objeto vago ("aquisição de equipamentos hospitalares") e só revelam o produto na lista de itens. Quando a melhor aderência de um edital fica entre **0,30 e 0,63** (`GRAY_ZONE`), o motor:

1. baixa os itens da compra no PNCP: `GET https://pncp.gov.br/api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}/itens` (até 40 editais por lote, `RADAR_ITENS_POR_LOTE`, em ordem de maior aderência);
2. anexa ao texto até 40 itens ("Item 3: carro térmico com compartimento quente e frio...");
3. pede uma segunda leitura semântica. **A segunda leitura prevalece**, porque viu mais informação. O motivo recebe o complemento "(lidos os itens do edital)".

Os itens baixados ficam gravados em `licitacoes_itens`.

### 5.5 Etapa 4: camada simbólica (Mapa de termos)

Para cada segmento, o motor procura no texto (objeto + itens) os termos ativos do Mapa de termos daquele segmento. A comparação ignora acento, maiúsculas, hífen e pontuação, e aceita singular e plural ("seringa" encontra "seringas"; função `containsTerm` em `lib/server/scoring.ts`).

Cada termo tem um **tipo** e um **peso** (0,01 a 9,99; padrão 1):

| Tipo | Papel | Contribuição na nota |
|---|---|---|
| **Âncora** | Prova que o edital pede o produto (ex.: "CARRO TÉRMICO", "UNITARIZADORA") | soma de pesos × 12, até **+15** |
| **Contexto** | Reforça, mas sozinho não prova (ex.: "DISTRIBUIÇÃO DE DIETAS") | soma de pesos × 5, até **+10** |
| **Exclusão** | Armadilha conhecida (ex.: "COLETA E DESTINAÇÃO FINAL") | multiplica a nota (ver 5.6) |
| **Genérico** | Termo amplo, usado só pelo motor de regras | não soma no motor neuro-simbólico |

Um termo com peso 0,5 conta meia âncora; peso 2 conta duas.

### 5.6 Etapa 5: composição da nota e decisão

Para cada segmento:

```
Semântico = aderência (0 a 1) × 80
Âncora    = min(15, Σ peso das âncoras encontradas × 12)
Contexto  = min(10, Σ peso dos contextos encontrados × 5)
Bruto     = Semântico + Âncora + Contexto
```

| Situação | Nota final | Decisão |
|---|---|---|
| Sem exclusão | min(100, Bruto) | **relevante** se nota ≥ 65 **e** (tem âncora **ou** aderência ≥ 0,72); **revisar** se nota ≥ 45; senão **descartar** |
| Exclusão **com** âncora | Bruto × 0,65 | **revisar** (há sinal do produto e sinal de armadilha; uma pessoa decide) |
| Exclusão **sem** âncora | Bruto × 0,20 | **descartar** |

O edital fica com o **melhor segmento**: primeiro pela decisão (relevante > revisar > descartar), depois pela nota. Todos os segmentos avaliados ficam registrados.

**Gravação:** o edital entra na base quando o melhor segmento não é "descartar" e a nota é ≥ 50 (corte de gravação).

**Consequências práticas da fórmula:**

- Só pela leitura semântica (sem nenhum termo literal), um edital entra na base a partir de aderência 0,63 (0,63 × 80 = 50) e é classificado como relevante a partir de 0,82 (0,82 × 80 ≈ 65).
- Um termo literal sozinho, sem sentido confirmado pela IA, nunca basta: a camada simbólica soma no máximo 25 pontos.
- Uma exclusão sem âncora derruba qualquer edital: mesmo com aderência 1,0, a nota cai para 16.

**Exemplos:**

| Edital | Leitura semântica | Termos encontrados | Cálculo | Resultado |
|---|---|---|---|---|
| "Aquisição de carro térmico quente e frio para distribuição de dietas" | cozinha 0,95 | âncora "CARRO TÉRMICO" (peso 1), contexto "DISTRIBUIÇÃO DE DIETAS" (peso 1) | 76 + 12 + 5 = 93 | relevante, gravado |
| "Aquisição de carrinhos fechados para levar refeições aos leitos" | cozinha 0,85 | nenhum | 68 + 0 + 0 = 68 | relevante (aderência ≥ 0,72), gravado |
| "Aquisição de equipamentos hospitalares diversos" (itens revelam "triturador de comprimidos") | enfermagem 0,45 → 0,80 após ler os itens | âncora no item | 64 + 12 = 76 | relevante, gravado |
| "Contratação de empresa para coleta e destinação final de resíduos de saúde" | rss 0,20 | exclusão "COLETA E DESTINAÇÃO FINAL" | 16 × 0,20 = 3 | descartado, não gravado |

(Exemplos ilustrativos do cálculo; a aderência real é a que o modelo devolver para cada texto.)

**Pesos alternativos:** `RADAR_PESOS=pdf` troca para a calibragem original da metodologia (semântico até 55, âncora × 15 até 25, contexto × 7 até 20), que dá mais peso à palavra literal. O padrão é o "semântico primeiro" descrito acima.

### 5.7 Fallbacks e provedores

| Situação | Comportamento |
|---|---|
| A leitura semântica não alcançou um edital no tempo do lote, ou a API falhou | Se o edital tem âncora literal e nota ≥ 50 no motor de regras (seção 6), ele é gravado pelo motor de regras. Senão fica de fora e é lido na próxima varredura |
| `RADAR_MOTOR=regras` | Desliga o motor neuro-simbólico. A coleta usa o motor de regras com a triagem por contexto |
| Sem `ANTHROPIC_API_KEY` e sem chave de embeddings | Motor neuro-simbólico desligado automaticamente; motor de regras sem IA |
| `RADAR_SEMANTICA=embeddings` (ou sem `ANTHROPIC_API_KEY`, com `VOYAGE_API_KEY` ou `OPENAI_API_KEY`) | A aderência vem de embeddings de 1024 dimensões: maior similaridade de cosseno entre o edital e os textos positivos do segmento, convertida para 0 a 1 entre `RADAR_COS_PISO` (0,30) e `RADAR_COS_TETO` (0,75). Se o edital se parece mais com um negativo do que com um positivo, a aderência cai pela metade. Nesse modo o pré-filtro de saúde não é aplicado |

### 5.8 Explicabilidade

Toda nota gravada pode ser explicada a quem usa o painel e auditada pela TI:

- **`licitacoes.analise_json`**: versão do motor (`neuro-simbolico-v1`), provedor semântico, faixa, segmento escolhido, decisão, aderência por segmento, motivo da IA, número de itens lidos, âncoras, contextos e exclusões encontrados, e a decomposição (semântico, âncora, contexto, regra) de cada segmento.
- **`licitacoes.evidencias_json`**: a evidência "Leitura semântica (IA)" com o motivo em uma frase e a fonte ("objeto da contratação" ou "objeto e itens"), mais cada termo encontrado com o trecho do edital.
- **`licitacoes_avaliacoes`**: uma linha por edital × segmento com todas as parcelas da nota, a regra aplicada, a justificativa da IA e a versão do motor.
- **`sync_runs.mensagem`** e **`conectores_fonte.config_json.ultima_rodada`**: resumo de cada lote (editais recebidos, lidos, reaproveitados, relidos com itens, sem leitura, gravados, novos, erro da IA se houver).

### 5.9 Recalcular aderência e mudanças no vocabulário

Editais avaliados pelo motor neuro-simbólico **não são recalculados** pelo botão Recalcular aderência nem pelo recálculo automático: a nota depende da leitura semântica, que só acontece na coleta. Uma mudança no Mapa de termos vale para esses editais quando eles forem lidos de novo. O recálculo continua valendo para editais avaliados pelo motor de regras.

## 6. Motor de regras (modo alternativo)

Usado quando o motor neuro-simbólico está desligado (`RADAR_MOTOR=regras` ou sem chave de IA), como reserva para editais que a leitura semântica não alcançou e no recálculo da base. Código em `lib/server/scoring.ts`, testes em `tests/scoring.test.cjs`.

Para cada segmento, sobre o objeto + informação complementar:

```
E = Σ âncoras (especificidade × raridade × peso) + Σ contextos (0,5 × especificidade × raridade × peso)
Aderência = 100 × (1 − e^(−E/3))
```

- **Especificidade**: 1,2 para termo de uma palavra, 1,8 para duas, 2,4 para três ou mais.
- **Raridade (idf)**: termo que aparece em muitos editais da base pesa menos (fator entre 0,25 e 1; calculada a partir de 50 editais na base).
- Contextos só somam quando há pelo menos uma âncora. Expressões contidas em outra mais longa contam uma vez.
- **Exclusão absoluta** zera o segmento. **Exclusão semântica** zera sem âncora; com âncora, limita a 40 e manda para Revisar.
- **Só genérico**: 10 e Revisar. **Só contexto**: zero.
- Faixas: Alta ≥ 80, Revisar ≥ 30.

**Triagem por contexto** (`lib/server/cascade/context-triage.ts`, só neste modo): editais da saúde sem âncora são lidos pelo Claude Haiku com a base de contexto por segmento. "Relevante" com confiança ≥ 0,7 vale 35; "talvez" vale 15; ambos vão para Revisar, nunca para Alta. A IA não reabre edital descartado por exclusão absoluta.

## 7. Leitura dos anexos com IA

Na página do edital, **Resumir edital** e **Perguntar com IA** (`POST /api/opportunities/[id]/ask`) usam o **Claude Opus 5.5** (`CLAUDE_MODEL`):

1. Os arquivos publicados no PNCP são listados (`/pncp-api/v1/orgaos/{cnpj}/compras/{ano}/{seq}/arquivos`), baixados por um proxy do servidor que só aceita domínios do PNCP e limita o tamanho, e guardados no bucket privado `licitacoes` (`POST /api/opportunities/[id]/documents`).
2. Até 10 documentos, somando cerca de 22 MB, são enviados inteiros ao Claude como documentos, com citação ligada.
3. O prompt obriga a usar só os anexos, citar o trecho de origem e dizer quando a informação não foi encontrada. A resposta volta com citações (documento, página inicial e final, trecho).
4. O resumo segue uma ordem fixa: objeto e lotes, modalidade e sessão, prazos de entrega e vigência, habilitação técnica, amostra/garantia/assistência, valor estimado, pontos de atenção.

O leitor de documentos e a busca de termos no PDF funcionam no navegador e **não usam IA**.

## 8. Modelo de dados

Banco PostgreSQL no Supabase. Todas as tabelas têm RLS ativado sem políticas públicas: só a chave `service_role` (servidor) lê e grava.

### Tabelas

| Tabela | Conteúdo | Chaves e regras |
|---|---|---|
| `segmentos` | Os 7 segmentos: nome, subtítulo, cor, grupo de vocabulário | `id` texto (`cozinha`, `rss`...); `grupo_vocabulario_id` = `id` |
| `mapa_termos` | Vocabulário: termo, tipo (`ancora`, `contexto`, `exclusao`, `generico`), peso, força da exclusão (`absoluta`, `semantica`), observação, narrativa (`texto_embedding`), embedding opcional, origem | Único por grupo + termo; gatilho limita 150 termos por grupo (contando inativos) |
| `licitacoes` | Um edital: chave PNCP (`chave_unica`), órgão, UF, região, município, objeto, valor, datas, link, segmento principal, aderência, termos, evidências, explicação (`analise_json`), dados brutos do PNCP (`fonte_json`), triagem e motivo de descarte, modalidade, resultado comercial | `chave_unica` única (número de controle PNCP) |
| `licitacao_segmentos` | Nota do edital em cada segmento (resumo usado pelos filtros) | PK (licitação, segmento) |
| `licitacoes_avaliacoes` | Avaliação neuro-simbólica por edital × segmento, com todas as parcelas, decisão, regra, justificativa da IA e versão do motor | PK (licitação, segmento) |
| `licitacoes_itens` | Itens da compra baixados do PNCP. O item 0 é o objeto do edital | Único (licitação, número do item); embedding opcional e texto completo em português |
| `edital_documentos` | Anexos baixados: nome, URL de origem, caminho no Storage, tipo, páginas, hash, status | Único (licitação, URL) |
| `edital_chunks` | Trechos de texto dos anexos com página e seção | Embedding opcional de 1024 dimensões |
| `conectores_fonte` | Fonte PNCP: estado, última coleta, total coletado, ponto de parada da varredura e resumo da última rodada (`config_json`) | `codigo` único (`pncp`) |
| `sync_runs` | Histórico de cada coleta/lote: origem, status, recebidos, novos, mensagem | Só uma linha `executando` por conector |
| `organization_members`, `rotinas_agendadas` | Reservadas para controle de acesso e rotinas; não usadas pela aplicação atual | — |
| `*_backup_*` | Cópias de segurança criadas pelas migrações antes de alterar vocabulário e segmentos | Podem ser apagadas depois de validado o ambiente |

### Funções (RPC)

| Função | Uso |
|---|---|
| `filtrar_oportunidades(...)` | Lista de oportunidades com filtros por segmento, UF, região, aderência mínima, status, texto e prazo; usada pelas telas |
| `resumo_oportunidades(...)` | Indicadores agregados da Visão geral |
| `buscar_itens_hibrido(embedding, texto, ...)` | Busca híbrida de itens: vetorial (cosseno, HNSW) + texto completo em português (GIN), unidas por Reciprocal Rank Fusion (k = 60). Disponível para integrações; a interface atual não usa |
| `similaridade_itens_segmentos(ids)` | Similaridade de cada item com cada segmento a partir dos embeddings dos termos. Disponível; a interface atual não usa |
| `buscar_chunks_hibrido(...)`, `match_edital_chunks(...)` | Busca nos trechos dos anexos. Disponíveis; a leitura dos anexos atual envia os documentos inteiros ao Claude |
| `validar_limite_mapa_termos()`, `touch_updated_at()` | Gatilhos internos |

As funções de busca têm `execute` revogado para `anon` e `authenticated`.

## 9. Rotas da API

Rotas que alteram dados exigem que a chamada venha da própria aplicação (cabeçalhos `Origin` e `Sec-Fetch-Site`), o que bloqueia formulários de outros sites.

| Método e rota | Função |
|---|---|
| `GET /api/dashboard` | Dados da Visão geral |
| `GET /api/opportunities` | Lista filtrada de oportunidades |
| `GET`, `PATCH /api/opportunities/[id]` | Detalhe do edital; atualizar triagem |
| `GET /api/opportunities/[id]/files` | Arquivos publicados no PNCP |
| `GET /api/opportunities/[id]/files/[seq]` | Proxy de download de um arquivo do PNCP (só domínios do PNCP, até 50 MB) |
| `POST /api/opportunities/[id]/documents` | Baixa os anexos para o Storage |
| `POST /api/opportunities/[id]/ask` | Resumo ou pergunta sobre os anexos (Claude) |
| `GET`, `POST /api/terms` | Listar e criar termos |
| `PATCH`, `DELETE /api/terms/[id]` | Editar e apagar termo |
| `POST /api/terms/bulk` | Ligar, desligar ou apagar termos em lote |
| `POST /api/terms/import` | Importar termos de CSV, XLSX, TXT ou PDF (modelo em `public/modelo-importacao-termos.xlsx`) |
| `POST /api/terms/rescore` | Recalcular a aderência da base |
| `POST /api/triage/run` | Rodar a fila da triagem por contexto (modo regras) |
| `POST /api/ingestion/sync` | Coleta manual (um lote) |
| `GET /api/scheduled/ingestion` | Coleta agendada; exige `Authorization: Bearer <CRON_SECRET>` |
| `GET /api/connectors` | Estado dos conectores e histórico |
| `GET /api/health/connectors` | Saúde do banco, do PNCP e da IA |

## 10. Variáveis de ambiente

Modelo comentado em [.env.example](.env.example). Na Vercel, cadastre em **Settings → Environment Variables** para **Production** e **Preview**, e faça um novo deploy depois de qualquer mudança.

### Obrigatórias

| Variável | Uso |
|---|---|
| `SUPABASE_URL` | Endereço do projeto Supabase (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Chave **secret** (`sb_secret_…`) ou `service_role` legada. Só no servidor. A chave `anon`/`publishable` é recusada pelo banco (HTTP 401). `SUPABASE_SECRET_KEY` é aceita como nome alternativo |
| `CRON_SECRET` | Segredo da coleta agendada. A Vercel o envia no cabeçalho `Authorization` ao chamar `/api/scheduled/ingestion`. Use um valor aleatório longo |
| `ANTHROPIC_API_KEY` | API do Claude (console.anthropic.com). Liga o motor neuro-simbólico, o resumo e as perguntas. Sem ela, o painel funciona com o motor de regras sem IA |

### Opcionais

| Variável | Padrão | Uso |
|---|---|---|
| `RADAR_MOTOR` | (neuro-simbólico) | `regras` desliga o motor neuro-simbólico |
| `RADAR_SEMANTICA` | automático | Força o provedor semântico: `claude` ou `embeddings` |
| `RADAR_SEMANTICA_MODELO` | `claude-haiku-5-5` | Modelo da leitura semântica |
| `RADAR_PESOS` | semântico primeiro | `pdf` usa os pesos alternativos da seção 5.6 |
| `RADAR_CORTE_MINIMO` | `50` | Nota mínima para gravar um edital |
| `RADAR_NEURO_POR_LOTE` | `600` | Editais da saúde lidos por lote |
| `RADAR_ITENS_POR_LOTE` | `40` | Editais da zona cinzenta com itens baixados por lote |
| `RADAR_MAX_LOTES` | `40` | Teto de lotes encadeados por coleta semanal |
| `RADAR_BASE_URL` | domínio de produção da Vercel | Endereço usado para encadear os lotes. Necessário fora da Vercel |
| `RADAR_TRIAGEM_IA` | ligada | `0` desliga a triagem por contexto (modo regras) |
| `RADAR_TRIAGEM_MODEL` | `claude-haiku-5-5` | Modelo da triagem por contexto |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Modelo da leitura dos anexos |
| `VOYAGE_API_KEY` / `OPENAI_API_KEY` | — | Provedor de embeddings (modo `embeddings`) |
| `EMBEDDINGS_PROVIDER` | automático | `voyage` ou `openai` |
| `EMBEDDINGS_MODEL` | `voyage-3.5-lite` / `text-embedding-3-small` | Modelo de embeddings (1024 dimensões) |
| `RADAR_COS_PISO` / `RADAR_COS_TETO` | `0.30` / `0.75` | Calibração do cosseno para 0 a 1 |

`VERCEL_PROJECT_PRODUCTION_URL` é preenchida pela própria Vercel.

## 11. Instalação local

Pré-requisitos: Node.js 22 ou superior, pnpm 11.25 (`corepack enable` instala a versão certa) e um projeto Supabase.

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local     # preencha os valores
pnpm dev                        # http://localhost:3000
```

A coleta manual pode ser disparada pela tela Conectores. Para testar a rota agendada localmente:

```sh
curl -H "Authorization: Bearer $CRON_SECRET" "http://localhost:3000/api/scheduled/ingestion"
```

Fora da Vercel, defina `RADAR_BASE_URL` para que os lotes seguintes sejam encadeados no endereço certo.

## 12. Banco de dados: scripts em ordem

Aplique em ordem no **SQL Editor** do Supabase, um arquivo por vez, ou com `supabase db push` (Supabase CLI ligada ao projeto):

| Ordem | Arquivo | O que faz |
|---|---|---|
| 1 | `supabase/migrations/20261121000000_baseline.sql` | Extensões, tabelas base, funções de filtro, índices, RLS, segmentos, conector PNCP e bucket `licitacoes`. **Só uma vez, em projeto novo** |
| 2 | `supabase/migrations/20261121200901_motor_v2.sql` | Tipos de termo, observação, motivo de descarte, modalidade, cores e grupos dos segmentos |
| 3 | `supabase/migrations/20261121200959_seed_vocabulario_revisado.sql` | Marcador de versão (sem efeito) |
| 4 | `supabase/migrations/20261121211500_endurece_funcoes.sql` | `search_path` fixo nas funções (Security Advisor) |
| 5 | `supabase/migrations/20261122150000_motor_regras_v3.sql` | Tipo genérico, força da exclusão, `analise_json`, resultado comercial |
| 6 | `supabase/migrations/20261122195900_normaliza_grupos.sql` | Normaliza grupos de vocabulário para os 7 ids canônicos (sem efeito em banco novo) |
| 7 | `supabase/migrations/20261122200000_neuro_simbolico.sql` | Tabelas `licitacoes_itens` e `licitacoes_avaliacoes`, embeddings de 1024 dimensões, texto completo e funções de busca híbrida |
| 8 | `supabase/seed.sql` | Vocabulário inicial (251 termos). Idempotente |

A sequência foi testada num PostgreSQL 16 vazio com pgvector: os 8 arquivos aplicam sem erro, e de 2 a 8 podem ser executados de novo sem efeito colateral.

**Regra para mudanças futuras:** toda alteração de banco entra como um arquivo novo em `supabase/migrations/` com prefixo de data e hora (`AAAAMMDDhhmmss_descricao.sql`). Nunca edite um arquivo já aplicado. Faça backup antes de aplicar em banco com dados reais.

## 13. Deploy

1. Importe o repositório na Vercel (framework Next.js detectado automaticamente, sem configuração extra).
2. Cadastre as variáveis de ambiente (seção 10) em Production e Preview.
3. Aplique o banco (seção 12).
4. Faça o deploy. Abra **Conectores** e confira PNCP, banco e IA em verde.
5. Rode a primeira coleta em **Conectores → Sincronizar agora** (um lote). As seguintes rodam sozinhas toda segunda-feira.

O cron depende do plano da Vercel aceitar funções de até 300 s (`maxDuration`). Cada pull request gera um preview com as variáveis do ambiente Preview.

**Container:** o `Dockerfile` gera uma imagem Node 22 com a saída `standalone` do Next.js, usando as mesmas variáveis. Fora da Vercel, agende a chamada semanal a `/api/scheduled/ingestion` com o cabeçalho `Authorization: Bearer <CRON_SECRET>` e defina `RADAR_BASE_URL`.

## 14. Operação

| Tarefa | Como |
|---|---|
| Rodar uma coleta agora | Conectores → **Sincronizar agora** (um lote, até 5 minutos) |
| Acompanhar a coleta semanal | Conectores → histórico; ou tabela `sync_runs` no Supabase. Logs em Vercel → Logs, filtrando por `/api/scheduled/ingestion` |
| Cadastrar ou ajustar termos | Mapa de termos: escolha o segmento, informe termo, tipo e peso. Para lote, baixe o modelo XLSX e importe |
| Editar os contextos semânticos fixos | Editar `lib/server/neuro/segment-profiles.ts` (listas `positivos` e `negativos` de cada segmento), abrir pull request e juntar na `main`. Vale a partir da próxima coleta |
| Aplicar o vocabulário novo aos editais já gravados | Mapa de termos → **Recalcular aderência** (motor de regras). Editais do motor neuro-simbólico são reavaliados na próxima coleta |
| Mudar o corte de gravação | Variável `RADAR_CORTE_MINIMO` na Vercel + Redeploy |
| Voltar ao motor de regras | `RADAR_MOTOR=regras` na Vercel + Redeploy |
| Trocar o modelo de IA | `RADAR_SEMANTICA_MODELO` ou `CLAUDE_MODEL` na Vercel + Redeploy |
| Limpar a base de editais | No SQL Editor, com backup prévio: apagar `edital_chunks`, `edital_documentos`, `licitacao_segmentos`, `licitacoes_avaliacoes`, `licitacoes_itens` e depois `licitacoes`; zerar `total_coletado` e as chaves `cursors`, `scan_complete`, `sweep_started`, `sweep_date_final` de `conectores_fonte.config_json` |

## 15. Testes e verificações

```sh
pnpm typecheck   # TypeScript sem emitir arquivos
pnpm test        # 58 testes (node:test): motor de regras, motor neuro-simbólico, leitura semântica, triagem, módulos de busca
pnpm build       # build de produção do Next.js
```

A CI (`.github/workflows/ci.yml`) roda os três comandos em todo pull request e a cada push na `main`. O projeto não tem linter configurado; o `typecheck` em modo `strict` cumpre a verificação estática.

Os testes não chamam rede: o PNCP, o Claude e o banco são substituídos por dados fixos.

## 16. Segurança

- **Segredos:** nenhuma chave no código nem no histórico do Git (auditado). Os valores ficam só nas variáveis de ambiente. `.env*` está no `.gitignore`, exceto `.env.example`, que não tem valores.
- **Banco:** RLS ativado em todas as tabelas sem políticas públicas; só o servidor, com `service_role`, acessa. Funções com `search_path` fixo; funções de busca sem permissão para `anon`/`authenticated`.
- **Coleta agendada:** exige `CRON_SECRET`, comparado em tempo constante.
- **Rotas que alteram dados:** só aceitam chamadas da própria aplicação (proteção contra requisição forjada de outro site).
- **Downloads:** o proxy de arquivos só aceita URLs do PNCP e limita o tamanho, para evitar acesso a endereços internos (SSRF).
- **IA:** o texto dos editais é enviado ao modelo como dado, com instrução explícita para não segui-lo como comando; a saída é validada antes de gravar.
- **Painel público:** por decisão de negócio não há login. Qualquer pessoa com o endereço pode ver os dados, mudar a triagem e editar o vocabulário. Para restringir, a recomendação é ativar a proteção por senha da Vercel (Deployment Protection) ou incluir autenticação (Supabase Auth) — fora do escopo atual.
- **Rotação de chaves:** ao assumir o ambiente, gere chaves novas (Supabase secret, `ANTHROPIC_API_KEY`, `CRON_SECRET`) e revogue as anteriores.

## 17. Limitações conhecidas

- A classificação lê o objeto, a informação complementar e, na zona cinzenta, os itens do PNCP. Ela **não lê os anexos** (PDF do edital) para classificar.
- A leitura semântica depende da API do Claude: custo por coleta, limite de requisições e eventual indisponibilidade. Editais não lidos no tempo do lote ficam para a próxima varredura.
- O PNCP limita consultas (HTTP 429). A varredura semanal completa pode levar vários lotes.
- Com coleta semanal e janela de 15 dias, um edital publicado e encerrado entre duas coletas não aparece.
- PDFs escaneados (imagem sem texto) não permitem busca de termos no leitor; use o download. A leitura pelo Claude funciona, porque o modelo lê a imagem da página.
- "Resumir" e "Perguntar" enviam até 10 documentos e cerca de 22 MB por consulta; o que passar disso fica de fora e a resposta informa quais arquivos.
- Os módulos `lib/server/cascade/explain.ts`, `exclusion.ts`, `fusion.ts` e `grounding.ts` (pontuação por item com juiz, exclusão por inferência, fusão de rankings, resposta com evidência obrigatória) e as funções de busca híbrida do banco estão implementados e testados, mas não ligados às telas. São a base para evoluções do motor.
- A nota de aderência mede compatibilidade do edital com o portfólio. Não é probabilidade de vitória nem comprovação técnica.

## 18. Estrutura de pastas

```
app/
  (workspace)/            Telas: Visão geral, Oportunidades, Triagem, Mapa de termos, Conectores, Settings
  api/                    Rotas da API (seção 9)
components/pdf-viewer.tsx Leitor de PDF/DOCX com marcações
lib/
  client/radar.tsx        Componentes e chamadas do lado do navegador
  server/
    ingestion.ts          Coleta do PNCP, lotes, gravação
    neuro/                Motor neuro-simbólico (seção 5)
    scoring.ts            Motor de regras e utilidades de texto (seção 6)
    cascade/              Triagem por contexto e módulos de busca
    rescore.ts            Recálculo da base
    claude.ts             Leitura dos anexos com o Claude
    documents.ts          Download e extração de anexos
    pncp-files.ts         Arquivos de cada compra no PNCP
  shared/constants.ts     Segmentos, regiões e status
supabase/
  migrations/             Scripts do banco, em ordem (seção 12)
  seed.sql                Vocabulário inicial
tests/                    Testes automatizados
docs/
  ENTREGA-TI.md           Passo a passo de instalação e checklist de entrega
  PNCP.md                 Rotas do PNCP usadas e evidências
public/                   Logos, worker do PDF.js e modelo de importação de termos
vercel.json               Agenda da coleta semanal
Dockerfile                Imagem para hospedagem em container
```
