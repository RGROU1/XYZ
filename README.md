# Radar de Licitações SisnacMed

**Documento técnico do sistema**

O Radar de Licitações é o sistema de inteligência comercial da SisnacMed para o mercado de compras públicas. Ele monitora as contratações publicadas no Portal Nacional de Contratações Públicas (PNCP), identifica por compreensão de contexto as que correspondem ao portfólio da empresa e as apresenta à equipe comercial com a justificativa da classificação, o edital original e uma camada de análise documental assistida por inteligência artificial.

Este documento descreve o problema de negócio que originou o sistema, as decisões de concepção, a arquitetura, a metodologia de classificação neuro-simbólica, o modelo de dados, a implantação, a operação e as limitações conhecidas.

## Sumário

1. [Sumário executivo](#1-sumário-executivo)
2. [Contexto e problema de negócio](#2-contexto-e-problema-de-negócio)
3. [Objetivos e escopo](#3-objetivos-e-escopo)
4. [Visão funcional](#4-visão-funcional)
5. [Arquitetura](#5-arquitetura)
6. [Aquisição de dados](#6-aquisição-de-dados)
7. [Metodologia de classificação: Inteligência Artificial Neuro-Simbólica](#7-metodologia-de-classificação-inteligência-artificial-neuro-simbólica)
8. [Análise documental do edital](#8-análise-documental-do-edital)
9. [Modelo de dados](#9-modelo-de-dados)
10. [Interfaces de programação](#10-interfaces-de-programação)
11. [Parâmetros de configuração](#11-parâmetros-de-configuração)
12. [Implantação](#12-implantação)
13. [Operação e manutenção](#13-operação-e-manutenção)
14. [Garantia de qualidade](#14-garantia-de-qualidade)
15. [Segurança](#15-segurança)
16. [Limitações e evolução](#16-limitações-e-evolução)
17. [Organização do código](#17-organização-do-código)

---

## 1. Sumário executivo

| Dimensão | Definição |
|---|---|
| Finalidade | Identificar, entre todas as contratações públicas com proposta aberta no país, as que correspondem aos sete segmentos de negócio da SisnacMed |
| Fonte | PNCP, API pública de consulta |
| Critério de entrada | Decisão do motor neuro-simbólico: **relevante** ou **revisar**. Editais classificados como **descartar** não são armazenados |
| Método | Leitura semântica do objeto e dos itens da contratação por modelo de linguagem, confrontada com perfis descritivos de cada segmento, complementada por regras simbólicas de reforço e veto |
| Periodicidade | Coleta semanal automática (segunda-feira, 6h, horário de Brasília), executada em lotes encadeados, e coleta sob demanda |
| Plataforma | Next.js e TypeScript na Vercel (região São Paulo), PostgreSQL no Supabase com pgvector e armazenamento de arquivos, API do Claude (Anthropic) |
| Explicabilidade | Cada classificação registra a nota de cada segmento, suas parcelas, a regra aplicada e a justificativa textual do modelo |

## 2. Contexto e problema de negócio

A SisnacMed atua em sete linhas de equipamentos e insumos hospitalares, vendidas em grande parte a hospitais e secretarias de saúde por meio de licitação. O volume de contratações publicadas no PNCP é da ordem de dezenas de milhares por quinzena, e a parcela pertinente ao portfólio da empresa é pequena e dispersa entre modalidades, órgãos e estados.

A prática anterior consistia em buscas manuais por palavra-chave em portais de compras. Esse método apresenta três deficiências estruturais:

1. **Baixa cobertura (falso negativo).** O comprador público descreve o mesmo produto de formas diversas. Um "carrinho fechado para transporte de dietas até o leito" é um carro térmico hospitalar, mas não contém essa expressão. A busca literal não o encontra.
2. **Baixa precisão (falso positivo).** Termos amplos como "refeição", "resíduo" ou "infusão" aparecem em contratações de serviço (fornecimento de refeições prontas, coleta terceirizada de resíduos) que não correspondem ao que a empresa vende.
3. **Custo operacional.** A leitura e a triagem manual de centenas de resultados por semana consomem tempo da equipe comercial e atrasam a preparação de propostas.

O Radar foi concebido para substituir a busca literal por uma classificação baseada em **compreensão de contexto**, mantendo o conhecimento comercial da equipe como componente explícito, auditável e editável do processo.

## 3. Objetivos e escopo

### Objetivos

- Varrer integralmente as contratações com proposta aberta no PNCP, nas modalidades relevantes, sem depender de lista de palavras-chave.
- Classificar cada contratação por segmento com critério consistente, explicável e calibrado para privilegiar a cobertura sem inundar a equipe com ruído.
- Concentrar em um único ambiente a triagem comercial, a leitura do edital e a análise documental.
- Permitir que a equipe comercial ajuste o conhecimento do sistema (vocabulário e perfis) sem alteração de código.

### Segmentos de negócio

| Segmento | Identificador | Portfólio |
|---|---|---|
| Cozinha Hospitalar | `cozinha` | Carros térmicos e sistemas de distribuição e manutenção de temperatura de refeições (linha Burlodge), louças hospitalares |
| Dispensários Eletrônicos | `dispensarios` | Dispensários automatizados de medicamentos e materiais, rastreabilidade |
| Enfermagem | `enfermagem` | Localizador de veias (Easy Vein), triturador de comprimidos (Easy Crusher) |
| Infusões | `infusoes` | Linha Kapsam para infusão, quimioterapia e nutrição parenteral |
| Unitarizadora | `unitarizadora` | Equipamentos de unitarização e fracionamento de medicamentos (fabricação própria) |
| Insumos | `insumos` | Materiais e insumos para farmácia e logística hospitalar |
| RSS Ambiental | `rss` | Equipamentos de tratamento de resíduos de serviço de saúde no local de geração (linha Celitron) |

### Fora do escopo

Controle de acesso por usuário (o painel é de acesso aberto por decisão de negócio), elaboração e envio de propostas, acompanhamento de resultado de certames e fontes de dados distintas do PNCP.

## 4. Visão funcional

| Módulo | Rota | Função |
|---|---|---|
| Visão geral | `/` | Indicadores consolidados, distribuição por segmento e faixa, agenda de encerramentos e mapa por unidade federativa |
| Oportunidades | `/oportunidades` | Relação dos editais classificados, ordenada por aderência, com filtros por texto, região, UF, segmento, situação de triagem e prazo |
| Detalhe do edital | `/oportunidades/[id]` | Dados da contratação, classificação por segmento com justificativa, triagem, documentos publicados, leitor do documento original com marcação de termos, resumo e consulta ao edital por IA |
| Triagem | `/triagem` | Quadro de acompanhamento em quatro estágios: novas, em análise, aprovadas e descartadas (com motivo) |
| Mapa de termos | `/inteligencia` | Manutenção do vocabulário simbólico por segmento: inclusão, importação, ativação, peso e tipo |
| Conectores | `/conectores` | Estado das integrações (PNCP, banco, IA), histórico de coletas e acionamento de coleta sob demanda |
| Configurações | `/settings` | Referências de acesso ao código, ao banco e à hospedagem, e descrição da metodologia |

## 5. Arquitetura

```
                        ┌───────────────────────────────────┐
  Vercel Cron  ───────► │  Aplicação Next.js 16             │ ───► PNCP (API pública de consulta)
  (semanal)             │  interface React + API /api       │ ───► API do Claude (Anthropic)
  Navegador    ───────► │  Node.js 22 · Vercel, região gru1 │ ───► Supabase
                        └───────────────────────────────────┘      PostgreSQL + pgvector + Storage
```

| Camada | Tecnologia | Responsabilidade |
|---|---|---|
| Aplicação | Next.js 16 (App Router), React 19, TypeScript 5.9 | Interface e API no mesmo projeto. Gráficos em Recharts |
| Visualização de documentos | pdfjs-dist 4.10 (PDF), mammoth (DOCX) | Renderização do edital no navegador com marcação de termos |
| Execução | Vercel, região `gru1` (São Paulo) | Publicação contínua a partir da branch `main`, ambientes de pré-visualização por pull request e agendamento da coleta. A região próxima ao PNCP reduz latência e falhas de rede na consulta ao portal |
| Persistência | Supabase: PostgreSQL com extensões `pgcrypto` e `vector` | Contratações, segmentos, vocabulário, avaliações, itens, documentos e histórico de coletas |
| Arquivos | Supabase Storage, bucket privado `licitacoes` | Cópia dos documentos do edital, obtidos do PNCP ou enviados pela equipe |
| Inteligência artificial | API do Claude | Seleção em duas etapas: peneira (Claude Haiku 5.5) e juiz final (Claude Fable 5.2, com Claude Opus 5.5 de reserva); análise documental |

Os diagramas detalhados de componentes, da coleta semanal, da página do edital e da metodologia de classificação estão em [`docs/DIAGRAMAS.md`](docs/DIAGRAMAS.md).

**Princípio de isolamento:** o navegador não acessa diretamente o banco nem a API de IA. Todas as credenciais residem em variáveis de ambiente do servidor, e o banco é acessado exclusivamente pela API da aplicação com a credencial de serviço.

## 6. Aquisição de dados

### 6.1 Origem e recorte

| Parâmetro | Valor | Fundamento |
|---|---|---|
| Serviço | `GET https://pncp.gov.br/api/consulta/v1/contratacoes/proposta` | Retorna apenas contratações com recebimento de proposta em aberto |
| Janela | Encerramento de proposta nos 15 dias seguintes | Prazo compatível com a preparação de proposta e com a periodicidade semanal |
| Modalidades | Pregão eletrônico (6), Dispensa (8), Concorrência eletrônica (4), Pregão presencial (7), Concorrência presencial (5) | Credenciamento é excluído por tratar majoritariamente de serviços |
| Paginação | 50 registros por página, da última para a primeira | Prioriza as publicações mais recentes |
| Resiliência | Até 4 tentativas por página em respostas 429 e 5xx, com respeito ao cabeçalho `Retry-After`; pausa de 1,2 s entre páginas | O PNCP aplica limite de requisições e apresenta instabilidade |

Rotas complementares do PNCP utilizadas: itens da compra (`/api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}/itens`) e documentos publicados (`/pncp-api/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}/arquivos`, com endereço alternativo `/api/pncp/v1/...`). Detalhes e evidências de contrato em [docs/PNCP.md](docs/PNCP.md).

### 6.2 Execução em lotes encadeados

A varredura completa do PNCP excede o tempo máximo de uma função de servidor (300 s). A coleta é, portanto, dividida em lotes:

- O agendador da Vercel aciona `GET /api/scheduled/ingestion` toda segunda-feira às 9h UTC (`vercel.json`), o que inicia uma varredura nova.
- Cada lote lê páginas do PNCP por aproximadamente dois minutos, classifica o conteúdo lido e persiste o resultado. O ponto de continuidade de cada modalidade é registrado em `conectores_fonte.config_json`.
- Enquanto a varredura não termina, cada lote aciona o seguinte no domínio de produção, autenticado com o segredo de agendamento, até o limite de 40 lotes (`RADAR_MAX_LOTES`).
- O último lote recalcula a base classificada pelo motor de regras (seção 7.8).

Uma varredura não concluída em sete dias é reiniciada. Um índice único em `sync_runs` impede execuções simultâneas.

### 6.3 Critério de persistência

É armazenado o edital cuja melhor avaliação por segmento resulta em **relevante** ou **revisar**. Não há corte percentual adicional: a decisão do motor é o critério de entrada. Editais classificados como **descartar** não são gravados. Editais já existentes preservam a situação de triagem quando reaparecem em coletas posteriores.

## 7. Metodologia de classificação: Inteligência Artificial Neuro-Simbólica

### 7.1 Fundamento

A classificação combina dois paradigmas complementares de inteligência artificial:

- **Componente neural (subsimbólico).** Um modelo de linguagem de grande porte interpreta o texto da contratação e estima, pelo significado, o grau de correspondência com cada segmento. Esse componente reconhece sinônimos, perífrases, descrições funcionais e nomes comerciais, resolvendo o problema de cobertura da busca literal.
- **Componente simbólico.** Um vocabulário controlado, mantido pela equipe comercial, expressa conhecimento explícito sob a forma de regras: termos que confirmam o produto, termos que o reforçam e termos que caracterizam contratações a evitar. Esse componente confere controle, previsibilidade e auditabilidade à decisão.

O princípio de projeto é que **o contexto decide e o termo literal apenas reforça ou veta**. Nenhum termo isolado é capaz de incluir um edital; inversamente, uma armadilha conhecida é capaz de excluí-lo mesmo diante de alta similaridade semântica.

A implementação reside em `lib/server/neuro/` (`semantic.ts`, `score.ts`, `ingest.ts`, `segment-profiles.ts`, `embeddings.ts`) e é orquestrada por `lib/server/ingestion.ts`.

### 7.2 Encadeamento

```
Contratações   1. Pré-seleção   2. Leitura        3. Zona de          4. Camada        5. Composição    6. Persistência
do PNCP   ──►  determinística ─► semântica   ──►  incerteza     ──►  simbólica   ──►  e decisão   ──►  e explicação
               (sem custo)      (aderência        (leitura dos        (reforço e       (relevante,
                                 0 a 1 por         itens e nova        veto)            revisar,
                                 segmento)         leitura)                             descartar)
```

### 7.3 Pré-seleção determinística

Antes de qualquer chamada ao modelo, um filtro léxico de baixo custo (`passesHealthGate`, em `lib/server/cascade/context-triage.ts`) retém as contratações com prazo em aberto e com indício do domínio da saúde no objeto (hospital, unidade de saúde, farmácia, medicamento, enfermagem, leito, esterilização, infusão, resíduo, nutrição, refeição, laboratório, entre outros), ou que já contenham termo âncora do vocabulário. O filtro é deliberadamente amplo: o custo de submeter um edital excedente ao modelo é marginal, enquanto o custo de descartar indevidamente uma oportunidade é comercial. Contratações de obras, combustíveis, material de escritório e congêneres são eliminadas nesta etapa.

O volume submetido à leitura semântica por lote é limitado a 600 editais (`RADAR_NEURO_POR_LOTE`); o excedente é tratado no lote seguinte.

### 7.4 Peneira semântica (componente neural, primeira etapa)

Cada contratação pré-selecionada é lida pelo **Claude Haiku 5.5** (`RADAR_SEMANTICA_MODELO`), em grupos de 30 por requisição e até seis requisições simultâneas. Esta etapa é uma **peneira de alta cobertura**: não decide a entrada na base. Segue para o juiz (seção 7.5) a contratação com aderência ≥ 0,30 em algum segmento (`RADAR_PENEIRA_MIN`).

**Perfis semânticos dos segmentos.** O conhecimento de domínio é apresentado ao modelo sob a forma de perfis descritivos, cada um composto por:

- **contextos positivos**: o que o segmento fornece, descrito em linguagem natural (função no ambiente hospitalar, formas usuais de descrição em editais, equipamentos, modelos e narrativas de cada termo);
- **contextos negativos**: armadilhas, isto é, contratações semanticamente próximas que não pertencem ao portfólio (por exemplo, para RSS, o serviço terceirizado de coleta e destinação final, quando a empresa fornece o equipamento de tratamento).

Os perfis resultam da união de duas fontes (`buildProfiles`):

| Fonte | Conteúdo | Manutenção |
|---|---|---|
| `lib/server/neuro/segment-profiles.ts` | 190 contextos de referência elaborados com a equipe comercial (positivos e negativos): cozinha 51, RSS 36, insumos 35, dispensários 27, enfermagem 15, infusões 15, unitarizadora 11. O catálogo de produtos por segmento usado pelo juiz final fica em `lib/server/neuro/judge.ts` e prevalece sobre os perfis em caso de conflito | Versionada no código |
| Tabela `mapa_termos` | Cada termo ativo, com sua observação e narrativa. Âncoras e contextos tornam-se positivos; exclusões tornam-se negativos | Editável pela interface, vigente a partir da coleta seguinte |

**Rubrica de calibração.** O modelo recebe uma escala fixa, que garante significado estável à nota entre execuções:

| Aderência | Interpretação |
|---|---|
| 0,90 a 1,00 | A contratação adquire claramente o produto central do segmento |
| 0,70 a 0,85 | Adquire produto do segmento entre outros itens, ou lote de equipamentos em que o produto é explícito |
| 0,55 a 0,65 | Provável: descrição genérica de equipamentos ou insumos hospitalares compatível com o segmento, sem detalhamento de itens |
| 0,30 a 0,50 | Possível, com sinal fraco: ambiente compatível sem indicação do produto |
| abaixo de 0,30 | Não pertence ao segmento |

Contratações que correspondem a uma armadilha do segmento recebem, nesse segmento, no máximo 0,20. A instrução estabelece postura conservadora: a maior parte das contratações públicas não pertence ao ramo.

**Entrada e saída.** O texto avaliado é o objeto e a informação complementar da contratação (até 2.500 caracteres), delimitado e declarado ao modelo como dado, não como instrução, o que mitiga a injeção de comandos por conteúdo de terceiros. A resposta é obtida por chamada de ferramenta estruturada (`registrar_aderencia`): para cada contratação, a aderência de 0 a 1 por segmento e uma justificativa de uma frase. A saída é validada (`parseSemantic`): identificadores desconhecidos, segmentos inexistentes e valores inválidos são descartados, e os valores são limitados ao intervalo [0, 1].

**Eficiência.** Os perfis compõem o prompt de sistema com cache, de modo que as requisições subsequentes de uma coleta reaproveitam o processamento dessa parte. O veredito é armazenado junto ao edital e reutilizado quando a mesma contratação reaparece, evitando nova leitura.

### 7.5 Itens e juiz final (segunda etapa)

**Motivo.** Medição de 25/11/2026 sobre as 38 contratações gravadas pela leitura de uma etapa: 1 era do ramo, 5 duvidosas e 32 irrelevantes. A leitura de uma etapa avaliava a área do hospital (nutrição, resíduos, cozinha) em vez do produto vendido, e aprovava armadilhas que ela própria identificava na justificativa. Conjunto de referência: `tests/fixtures/selecao-referencia-2026-11-25.json`.

**Itens.** Para as contratações aprovadas na peneira, o motor obtém os itens da compra no PNCP (até 40 contratações por lote, `RADAR_ITENS_POR_LOTE`, priorizadas por aderência) e incorpora até 40 descrições ao texto.

**Juiz.** O texto com os itens é submetido ao modelo mais capaz disponível, **Claude Fable 5.2** (`RADAR_JUIZ_MODELO`; se a conta não tiver acesso, **Claude Opus 5.5**, `RADAR_JUIZ_MODELO_RESERVA`), com raciocínio interno, em grupos de 6 (`RADAR_JUIZ_LOTE`), esforço `medium` (`RADAR_JUIZ_ESFORCO`). A pergunta é única: *a contratação compra um produto que a SisnacMed vende?* O critério é o **catálogo** por segmento (`CATALOGO`, em `lib/server/neuro/judge.ts`), com o que a empresa vende e o que parece mas não é; os perfis completos seguem como referência de vocabulário. Para cada contratação, o juiz devolve segmento, veredito, produto identificado e justificativa:

| Veredito | Quando | Aderência usada na nota |
|---|---|---|
| compra | O objeto ou os itens nomeiam um produto do catálogo | 0,90 (relevante) |
| talvez | O texto indica uma família de produto do catálogo sem detalhar, e nada o exclui | 0,65 (revisar) |
| nao | Todo o resto: material genérico, serviço, compra do medicamento ou da nutrição pronta, armadilhas | descarta |

**Regras de entrada.** Só entra na base a contratação julgada como *compra* ou *talvez*, no segmento indicado pelo juiz, com nota ≥ 50 (`RADAR_CORTE_MINIMO`). Termos literais de outros segmentos não criam segmento novo. Contratação não julgada (barrada na peneira, sem tempo no lote ou falha da API) não entra.

**Medição.** `node scripts/avaliar-selecao.cjs` (com `ANTHROPIC_API_KEY`) julga o conjunto de referência e informa precisão, cobertura, tokens e custo.

### 7.6 Camada simbólica

Para cada segmento, o motor verifica no texto (objeto e itens) a ocorrência dos termos ativos do vocabulário daquele segmento. A comparação é normalizada quanto a acentuação, caixa, hifenização e pontuação, e admite flexão de número (`containsTerm`, em `lib/server/scoring.ts`).

| Tipo | Função | Efeito na nota |
|---|---|---|
| Âncora | Confirma o produto | Σ pesos × 12, limitado a **+15** |
| Contexto | Reforça sem confirmar | Σ pesos × 5, limitado a **+10** |
| Exclusão | Caracteriza contratação a evitar | Fator multiplicativo (seção 7.7) |
| Genérico | Termo amplo | Sem efeito neste motor |

O peso de cada termo varia de 0,01 a 9,99 (padrão 1). Uma exclusão contida em uma âncora efetivamente encontrada é desconsiderada (por exemplo, a exclusão "bomba de infusão" diante da âncora "preenchimento bomba de infusão").

### 7.7 Composição da nota e decisão

Para cada segmento:

```
Semântico = aderência × 80
Âncora    = min(15, Σ pesos das âncoras encontradas × 12)
Contexto  = min(10, Σ pesos dos contextos encontrados × 5)
Bruto     = Semântico + Âncora + Contexto
```

| Situação | Nota final | Decisão |
|---|---|---|
| Sem exclusão | min(100, Bruto) | **Relevante** se nota ≥ 65 e (âncora presente ou aderência ≥ 0,72); **revisar** se nota ≥ 45; caso contrário, **descartar** |
| Exclusão com âncora | Bruto × 0,65 | **Revisar**: sinais conflitantes, decisão humana |
| Exclusão sem âncora | Bruto × 0,20 | **Descartar** |

A contratação assume o melhor segmento, ordenado primeiro pela decisão e depois pela nota. Todas as avaliações por segmento são preservadas.

**Propriedades decorrentes da fórmula:**

- Pela leitura semântica isolada, sem qualquer termo literal, uma contratação atinge **revisar** a partir de aderência 0,57 e **relevante** a partir de 0,82.
- A camada simbólica contribui com no máximo 25 pontos e, portanto, não é capaz de, isoladamente, levar um edital à faixa de revisão. O termo literal não constitui porta de entrada.
- Uma exclusão sem âncora reduz qualquer nota a no máximo 20, o que assegura o descarte das armadilhas conhecidas.

**Exemplos de cálculo** (ilustrativos; a aderência efetiva é a atribuída pelo modelo a cada texto):

| Objeto da contratação | Aderência | Termos | Cálculo | Decisão |
|---|---|---|---|---|
| Carro térmico quente e frio para distribuição de dietas | cozinha 0,95 | âncora "carro térmico", contexto "distribuição de dietas" | 76 + 12 + 5 = 93 | Relevante |
| Carrinhos fechados para transporte de refeições aos leitos | cozinha 0,85 | nenhum | 68 | Relevante |
| Equipamentos hospitalares diversos; item revela triturador de comprimidos | enfermagem 0,45, depois 0,80 com os itens | âncora no item | 64 + 12 = 76 | Relevante |
| Equipamentos para central de material, sem detalhamento | rss 0,60 | nenhum | 48 | Revisar |
| Serviço de coleta e destinação final de resíduos de saúde | rss 0,20 | exclusão "coleta e destinação final" | 16 × 0,20 = 3 | Descartar |

**Calibração alternativa.** `RADAR_PESOS=pdf` adota pesos que atribuem maior influência ao termo literal (semântico até 55; âncora × 15 até 25; contexto × 7 até 20). A configuração padrão é a descrita acima.

### 7.8 Contingência e modos alternativos

| Condição | Comportamento |
|---|---|
| Peneira ou juiz indisponíveis para um edital no tempo do lote, ou falha da API | O edital não é armazenado (o termo literal não é suficiente). Após quatro falhas, o lote interrompe as chamadas ao modelo |
| `RADAR_MOTOR=regras` ou ausência de credencial de IA | Desativa o motor neuro-simbólico. A classificação passa ao motor de regras |
| `RADAR_SEMANTICA=embeddings` (credencial `VOYAGE_API_KEY` ou `OPENAI_API_KEY`) | A aderência é estimada por similaridade de cosseno entre vetores de 1024 dimensões do edital e dos contextos positivos, normalizada entre `RADAR_COS_PISO` (0,30) e `RADAR_COS_TETO` (0,75) e reduzida à metade quando o edital se aproxima mais de um contexto negativo |

**Motor de regras** (`lib/server/scoring.ts`). Mantido como contingência e para a base histórica. Para cada segmento, calcula a evidência E como a soma, sobre âncoras, de especificidade × raridade × peso, acrescida de metade desse valor para contextos (apenas na presença de âncora), e converte em índice por `100 × (1 − e^(−E/3))`. A especificidade é 1,2, 1,8 ou 2,4 conforme o termo tenha uma, duas ou três ou mais palavras; a raridade (idf, entre 0,25 e 1) reduz o peso de termos frequentes na base. Exclusão absoluta anula o segmento; exclusão semântica anula sem âncora e limita a 40 com âncora. Nesse modo, uma triagem complementar por modelo de linguagem (`context-triage.ts`) avalia editais da saúde sem âncora e atribui até 35 pontos, sempre na faixa de revisão.

**Recálculo.** O recálculo da base (automático, ao detectar alteração do vocabulário, ou acionado no Mapa de termos) aplica-se apenas a editais avaliados pelo motor de regras. Editais avaliados pelo motor neuro-simbólico são reavaliados na coleta, porque sua nota depende da leitura semântica.

### 7.9 Explicabilidade e rastreabilidade

| Registro | Conteúdo |
|---|---|
| `licitacoes.analise_json` | Versão do motor (`neuro-simbolico-v2`), provedor semântico, decisão, segmento, aderência por segmento, veredito do juiz (modelo, produto identificado), justificativa do modelo, itens lidos, termos encontrados e decomposição da nota de cada segmento |
| `licitacoes.evidencias_json` | Evidência "Leitura semântica (IA)" com a justificativa e a fonte considerada (objeto, ou objeto e itens), e cada termo encontrado com o trecho correspondente |
| `licitacoes_avaliacoes` | Uma linha por edital e segmento, com parcelas, nota, decisão, regra, justificativa e versão do motor |
| `sync_runs.mensagem`, `conectores_fonte.config_json.ultima_rodada` | Indicadores de cada lote: recebidos, lidos, reaproveitados, relidos com itens, não lidos, gravados, novos, distribuição por faixa de aderência e amostra dos editais de maior aderência com a respectiva justificativa |

## 8. Análise documental do edital

**Obtenção do documento.** Os documentos publicados são listados e obtidos do PNCP por intermédio de um proxy do servidor que aceita exclusivamente domínios do portal e limita o tamanho a 50 MB. Quando o servidor não obtém resposta do PNCP, a interface consulta o portal diretamente a partir do navegador do usuário. Na ausência do documento no PNCP, a página do edital oferece acesso ao sistema de compras do órgão (`linkSistemaOrigem`) e permite o envio manual do PDF ou DOCX (até 20 MB), transmitido diretamente ao bucket privado por endereço assinado e processado em seguida.

**Leitura.** O documento é exibido página a página, com marcação de todos os termos ativos do vocabulário. Essa funcionalidade não utiliza IA.

**Resumo e consulta.** A seção Faça buscas no edital aceita perguntas, dúvidas e pedidos de sugestão em texto livre; a conversa envia as três trocas anteriores (só o texto) para dar contexto às perguntas de acompanhamento. Os anexos não são reenviados inteiros a cada pergunta. O texto extraído na leitura dos anexos (tabela `edital_chunks`, com a página de cada trecho) é ordenado por relevância para a pergunta (`lib/server/edital-retrieval.ts`: busca BM25 com normalização de acentos, radical do português, sinônimos de termos de licitação e peso maior para edital e termo de referência). Seguem para o **Claude Fable 5.2** (`CLAUDE_MODEL`, o modelo mais capaz da API, com esforço `high`; se a conta não tiver acesso, a pergunta é refeita com o Claude Opus 5.5, `CLAUDE_MODEL_RESERVA`) os trechos mais relevantes até cerca de 70 mil caracteres por pergunta e 140 mil por resumo, sempre com o preâmbulo do edital; quando o edital inteiro cabe nesse limite, ele segue completo. Cada trecho é dividido em blocos curtos com citação nativa, de modo que a citação aponta documento, página e frase. PDF digitalizado, sem texto extraível, segue como PDF (até 60 páginas), em cache de 1 hora. O modelo é instruído a extrair fatos exclusivamente dos trechos, a citar a origem, a copiar números e datas literalmente, a mostrar informações conflitantes entre documentos e a responder que a informação não foi encontrada nos trechos lidos quando for o caso. Cada resposta mostra a cobertura (quantos trechos foram lidos) e o custo estimado. Cada chamada é registrada na tabela `edital_perguntas` (modelo, tokens, custo, trechos) e o total do dia é comparado ao limite `CLAUDE_LIMITE_DIARIO_USD`. O resumo segue estrutura fixa: objeto e lotes, modalidade e sessão, prazos de entrega e vigência, habilitação técnica, amostra, garantia e assistência, valor estimado e pontos de atenção.

## 9. Modelo de dados

Banco PostgreSQL gerenciado pelo Supabase. Todas as tabelas têm segurança em nível de linha (RLS) ativada sem políticas de acesso público; somente a credencial de serviço do servidor lê e grava.

### Tabelas

| Tabela | Conteúdo | Restrições |
|---|---|---|
| `segmentos` | Os sete segmentos: nome, subtítulo, cor e grupo de vocabulário | Chave textual (`cozinha`, `rss`...); `grupo_vocabulario_id` igual ao identificador |
| `mapa_termos` | Vocabulário: termo, tipo (`ancora`, `contexto`, `exclusao`, `generico`), peso, força da exclusão (`absoluta`, `semantica`), observação, narrativa, vetor opcional, origem | Unicidade por grupo e termo; limite de 150 termos por grupo, inclusive inativos |
| `licitacoes` | Contratação: chave PNCP, órgão, localização, objeto, valor, datas, segmento principal, aderência, termos, evidências, análise, dados originais (`fonte_json`), triagem, modalidade, resultado comercial | `chave_unica` única (número de controle PNCP) |
| `licitacao_segmentos` | Aderência por segmento, usada nos filtros | Chave (licitação, segmento) |
| `licitacoes_avaliacoes` | Avaliação neuro-simbólica por licitação e segmento | Chave (licitação, segmento) |
| `licitacoes_itens` | Itens da compra; o item 0 representa o objeto | Unicidade (licitação, item); vetor opcional e índice textual em português |
| `edital_documentos` | Documentos do edital: origem, caminho no Storage, tipo, páginas, hash, situação | Unicidade (licitação, origem) |
| `edital_chunks` | Trechos de texto dos documentos com página e seção | Vetor opcional de 1024 dimensões |
| `conectores_fonte` | Estado da integração com o PNCP, ponto de continuidade e indicadores da última rodada | `codigo` único |
| `sync_runs` | Registro de cada execução de coleta | Uma execução em andamento por conector |
| `organization_members`, `rotinas_agendadas` | Reservadas para controle de acesso e rotinas; sem uso na versão atual | — |
| `*_backup_*` | Cópias de segurança geradas pelas migrações de normalização | Removíveis após validação do ambiente |

### Funções

| Função | Finalidade |
|---|---|
| `filtrar_oportunidades` | Consulta filtrada das oportunidades (segmento, UF, região, aderência, situação, texto, prazo) |
| `resumo_oportunidades` | Indicadores consolidados |
| `buscar_itens_hibrido` | Busca híbrida de itens: vetorial (cosseno, índice HNSW) e textual em português (GIN), combinadas por Reciprocal Rank Fusion (k = 60). Disponível para integrações |
| `similaridade_itens_segmentos` | Similaridade entre itens e segmentos a partir dos vetores do vocabulário. Disponível para integrações |
| `buscar_chunks_hibrido`, `match_edital_chunks` | Busca em trechos de documentos. Disponíveis; a análise documental vigente submete os documentos integrais ao modelo |
| `validar_limite_mapa_termos`, `touch_updated_at` | Gatilhos internos |

As funções de busca têm permissão de execução revogada para os papéis `anon` e `authenticated`.

## 10. Interfaces de programação

Rotas que alteram dados exigem origem na própria aplicação (cabeçalhos `Origin` e `Sec-Fetch-Site`).

| Método e rota | Finalidade |
|---|---|
| `GET /api/dashboard` | Indicadores da Visão geral |
| `GET /api/opportunities` | Oportunidades filtradas |
| `GET`, `PATCH /api/opportunities/[id]` | Detalhe da contratação; atualização da triagem |
| `GET /api/opportunities/[id]/files` | Documentos publicados no PNCP |
| `GET /api/opportunities/[id]/files/[seq]` | Proxy de obtenção de documento do PNCP |
| `POST /api/opportunities/[id]/documents` | Cópia dos documentos do PNCP para o Storage |
| `GET /api/opportunities/[id]/documents/[docId]` | Leitura de documento armazenado |
| `POST /api/opportunities/[id]/upload` e `/upload/complete` | Envio manual de documento por endereço assinado e processamento |
| `POST /api/opportunities/[id]/ask` | Resumo ou consulta ao edital |
| `GET`, `POST /api/terms`; `PATCH`, `DELETE /api/terms/[id]` | Manutenção do vocabulário |
| `POST /api/terms/bulk`, `/api/terms/import`, `/api/terms/rescore` | Operações em lote, importação (CSV, XLSX, TXT, PDF; modelo em `public/modelo-importacao-termos.xlsx`) e recálculo |
| `POST /api/triage/run` | Triagem complementar do motor de regras |
| `POST /api/ingestion/sync` | Coleta sob demanda (um lote) |
| `GET /api/scheduled/ingestion` | Coleta agendada; exige `Authorization: Bearer <CRON_SECRET>` |
| `GET /api/connectors`, `/api/health/connectors` | Estado e verificação das integrações |

## 11. Parâmetros de configuração

Modelo comentado em [.env.example](.env.example). Alterações em variáveis exigem nova publicação para entrar em vigor.

### Obrigatórios

| Variável | Finalidade |
|---|---|
| `SUPABASE_URL` | Endereço do projeto Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Credencial de serviço (`sb_secret_…` ou `service_role`). A credencial pública (`anon`/`publishable`) é recusada. Aceita também o nome `SUPABASE_SECRET_KEY` |
| `CRON_SECRET` | Segredo da coleta agendada e do encadeamento de lotes |
| `ANTHROPIC_API_KEY` | Credencial da API do Claude. Na ausência, o sistema opera com o motor de regras e sem análise documental |

### Opcionais

| Variável | Padrão | Finalidade |
|---|---|---|
| `RADAR_MOTOR` | neuro-simbólico | `regras` desativa o motor neuro-simbólico |
| `RADAR_SEMANTICA` | automático | Provedor semântico: `claude` ou `embeddings` |
| `RADAR_SEMANTICA_MODELO` | `claude-haiku-5-5` | Modelo da peneira (primeira etapa) |
| `RADAR_PENEIRA_MIN` | `0.3` | Aderência mínima da peneira para ir ao juiz |
| `RADAR_JUIZ_MODELO` | `claude-fable-5-2` | Modelo do juiz final |
| `RADAR_JUIZ_MODELO_RESERVA` | `claude-opus-5-5` | Juiz usado se a conta não tiver acesso ao principal |
| `RADAR_JUIZ_ESFORCO` | `medium` | Esforço de raciocínio do juiz |
| `RADAR_PESOS` | semântico prioritário | `pdf` adota a calibração alternativa |
| `RADAR_CORTE_MINIMO` | `50` | Nota mínima no modo de contingência por regras |
| `RADAR_NEURO_POR_LOTE` | `600` | Editais submetidos à leitura semântica por lote |
| `RADAR_ITENS_POR_LOTE` | `40` | Editais da zona de incerteza com leitura de itens por lote |
| `RADAR_MAX_LOTES` | `40` | Limite de lotes por coleta |
| `RADAR_BASE_URL` | domínio de produção da Vercel | Endereço para encadeamento de lotes fora da Vercel |
| `RADAR_TRIAGEM_IA`, `RADAR_TRIAGEM_MODEL` | ativa, `claude-haiku-5-5` | Triagem complementar do motor de regras |
| `CLAUDE_MODEL` | `claude-fable-5-2` | Modelo da análise documental (o mais capaz da API) |
| `CLAUDE_MODEL_RESERVA` | `claude-opus-5-5` | Modelo usado quando `CLAUDE_MODEL` não está disponível para a conta |
| `CLAUDE_LIMITE_DIARIO_USD` | `10` | Gasto máximo por dia com perguntas e resumos de edital; `0` desliga o limite |
| `CLAUDE_MAX_CHARS_PERGUNTA`, `CLAUDE_MAX_CHARS_RESUMO` | `70000`, `140000` | Texto do edital enviado por pergunta e por resumo |
| `VOYAGE_API_KEY`, `OPENAI_API_KEY`, `EMBEDDINGS_PROVIDER`, `EMBEDDINGS_MODEL` | — | Provedor de vetores (modo `embeddings`) |
| `RADAR_COS_PISO`, `RADAR_COS_TETO` | `0.30`, `0.75` | Normalização do cosseno |

## 12. Implantação

### 12.1 Requisitos

Conta GitHub com acesso ao repositório; projeto Supabase (recomendada a região São Paulo); conta Vercel com suporte a funções de 300 s e agendamento; credencial da API da Anthropic com limite de gasto definido. Para execução local: Node.js 22 ou superior e pnpm 11.25 (`corepack enable`).

Observação sobre propriedade do código: o fork de um repositório privado permanece vinculado ao original e pode ser removido se o acesso for revogado. Para uma cópia independente na organização da SisnacMed, recomenda-se o espelhamento (`git clone --bare` seguido de `git push --mirror` para um repositório próprio).

### 12.2 Banco de dados

Os scripts devem ser aplicados na ordem abaixo, pelo SQL Editor do Supabase ou por `supabase db push`:

| Ordem | Script | Conteúdo |
|---|---|---|
| 1 | `supabase/migrations/20261121000000_baseline.sql` | Extensões, tabelas, funções de consulta, índices, RLS, segmentos, conector PNCP e bucket. Aplicação única em projeto novo |
| 2 | `supabase/migrations/20261121200901_motor_v2.sql` | Tipos de termo, observação, motivo de descarte, modalidade, cores e grupos |
| 3 | `supabase/migrations/20261121200959_seed_vocabulario_revisado.sql` | Marcador de versão |
| 4 | `supabase/migrations/20261121211500_endurece_funcoes.sql` | `search_path` fixo nas funções |
| 5 | `supabase/migrations/20261122150000_motor_regras_v3.sql` | Tipo genérico, força da exclusão, análise e resultado comercial |
| 6 | `supabase/migrations/20261122195900_normaliza_grupos.sql` | Normalização dos grupos de vocabulário |
| 7 | `supabase/migrations/20261122200000_neuro_simbolico.sql` | Itens, avaliações, vetores de 1024 dimensões, índices textuais e busca híbrida |
| 8 | `supabase/seed.sql` | Vocabulário inicial (251 termos), idempotente |

A sequência foi validada em PostgreSQL 16 com pgvector, em banco vazio: todos os scripts são aplicados sem erro, e os scripts 2 a 8 são reexecutáveis sem efeito colateral. O resultado esperado é de 7 segmentos, 251 termos, 1 conector e o bucket `licitacoes`.

Alterações futuras de esquema devem ser incluídas como novos arquivos em `supabase/migrations/`, com prefixo `AAAAMMDDhhmmss`, sem modificação de scripts já aplicados.

### 12.3 Aplicação

A aplicação é importada na Vercel como projeto Next.js, sem configuração adicional de build. As quatro variáveis obrigatórias devem ser cadastradas nos ambientes Production e Preview. O arquivo `vercel.json` define a região de execução (`gru1`) e o agendamento semanal; após a publicação, o agendamento deve constar em Settings → Cron Jobs.

A validação de implantação compreende: verificação das integrações na tela Conectores; execução de uma coleta sob demanda; verificação de editais classificados com a evidência de leitura semântica; abertura de um documento e execução do resumo; e acionamento da rota agendada com o cabeçalho de autorização, com observação do encadeamento de lotes.

Como alternativa à Vercel, o `Dockerfile` produz imagem Node 22 com a saída `standalone` do Next.js. Nesse caso, o agendamento semanal deve ser provido externamente e `RADAR_BASE_URL` deve ser definida.

### 12.4 Execução local

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm dev
```

Recomenda-se projeto Supabase distinto para desenvolvimento.

## 13. Operação e manutenção

| Atividade | Procedimento |
|---|---|
| Acompanhamento da coleta | Histórico em Conectores ou tabela `sync_runs`; registros de execução na Vercel, rota `/api/scheduled/ingestion` |
| Coleta extraordinária | Conectores → Sincronizar agora (um lote) |
| Manutenção do vocabulário | Mapa de termos: inclusão individual ou importação em lote, com tipo e peso. Vigente na coleta seguinte |
| Manutenção dos perfis semânticos | Edição de `lib/server/neuro/segment-profiles.ts` por pull request. Vigente na coleta seguinte |
| Ajuste de modelo ou de calibração | Variáveis `RADAR_SEMANTICA_MODELO`, `CLAUDE_MODEL`, `RADAR_PESOS`, seguidas de nova publicação |
| Contingência | `RADAR_MOTOR=regras` |
| Reinício da base | Com cópia de segurança prévia: remoção de `edital_chunks`, `edital_documentos`, `licitacao_segmentos`, `licitacoes_avaliacoes`, `licitacoes_itens` e `licitacoes`, nessa ordem, e limpeza de `total_coletado` e das chaves de continuidade em `conectores_fonte.config_json` |
| Diagnóstico | Mensagens de erro da API do Claude e do PNCP são registradas em `sync_runs.mensagem`. Erros de obtenção de documentos informam a região do servidor |

## 14. Garantia de qualidade

```sh
pnpm typecheck
pnpm test
pnpm build
```

O conjunto automatizado contém 58 testes (`node:test`) cobrindo o motor de regras, a composição neuro-simbólica, a validação da saída semântica, a triagem complementar e os módulos de busca e fundamentação. Os testes não dependem de rede: PNCP, modelo e banco são substituídos por dados controlados. A integração contínua (`.github/workflows/ci.yml`) executa verificação de tipos em modo estrito, testes e build a cada pull request e a cada atualização da `main`.

## 15. Segurança

| Aspecto | Controle |
|---|---|
| Credenciais | Exclusivamente em variáveis de ambiente do servidor. Repositório e histórico auditados sem ocorrência de segredos. Arquivos `.env*` excluídos do versionamento, exceto o modelo sem valores |
| Banco | RLS em todas as tabelas sem políticas públicas; `search_path` fixo; funções de busca sem permissão para papéis públicos |
| Agendamento | Segredo verificado por comparação em tempo constante |
| Alteração de dados | Aceita apenas requisições originadas na própria aplicação |
| Obtenção de documentos | Restrita a domínios do PNCP e limitada em tamanho, prevenindo requisições a endereços internos (SSRF). Envio manual por endereço assinado de uso único, com tipo e tamanho validados |
| Modelos de linguagem | Conteúdo de terceiros delimitado e declarado como dado; saídas validadas antes da persistência |
| Acesso ao painel | Aberto, sem autenticação, por decisão de negócio. Qualquer pessoa com o endereço pode consultar dados, alterar a triagem e o vocabulário. A restrição pode ser obtida por proteção de implantação da Vercel ou por autenticação (Supabase Auth) |
| Rotação | Recomenda-se gerar novas credenciais (Supabase, Anthropic, `CRON_SECRET`) ao assumir o ambiente e revogar as anteriores |

## 16. Limitações e evolução

**Limitações conhecidas**

- A classificação considera objeto, informação complementar e, na zona de incerteza, itens. O conteúdo integral do edital não integra a classificação.
- A leitura semântica depende da disponibilidade, do limite de uso e do custo da API do Claude. Editais não avaliados em um lote são tratados na varredura seguinte.
- O PNCP aplica limite de requisições e apresenta instabilidade, o que pode estender a varredura por diversos lotes.
- Com periodicidade semanal e janela de 15 dias, contratações publicadas e encerradas entre duas coletas não são capturadas.
- As marcações de termos no leitor não operam em documentos digitalizados sem camada de texto; o resumo e as perguntas sobre o edital operam, pois o modelo interpreta a imagem da página.
- A análise documental considera até dez documentos e cerca de 22 MB por consulta; documentos excedentes são informados na resposta.
- A aderência expressa compatibilidade com o portfólio; não representa probabilidade de êxito nem conformidade técnica.

**Componentes preparados para evolução**

Os módulos `explain.ts`, `exclusion.ts`, `fusion.ts` e `grounding.ts` em `lib/server/cascade/` implementam avaliação por item com juiz de linguagem, exclusão por inferência textual, fusão de rankings e resposta com fundamentação obrigatória. Em conjunto com as funções de busca híbrida do banco, constituem a base para a classificação por item e para a busca semântica sobre a base histórica. Estão testados e não integrados à interface.

## 17. Organização do código

```
app/
  (workspace)/              Módulos da interface
  api/                      API da aplicação (seção 10)
components/pdf-viewer.tsx   Visualizador de documentos
lib/
  client/radar.tsx          Componentes e acesso à API no navegador
  server/
    ingestion.ts            Coleta, lotes e persistência
    neuro/                  Motor neuro-simbólico (seção 7)
    scoring.ts              Motor de regras e normalização de texto
    cascade/                Pré-seleção, triagem complementar e módulos de evolução
    rescore.ts              Recálculo da base
    claude.ts               Análise documental
    documents.ts            Obtenção, envio e extração de documentos
    pncp-files.ts           Documentos da contratação no PNCP
  shared/constants.ts       Segmentos, regiões e situações de triagem
supabase/
  migrations/               Esquema do banco (seção 12.2)
  seed.sql                  Vocabulário inicial
tests/                      Testes automatizados
docs/PNCP.md                Contrato das rotas do PNCP utilizadas
public/                     Identidade visual, worker do PDF.js e modelo de importação
vercel.json                 Região de execução e agendamento
Dockerfile                  Imagem para execução em contêiner
```
