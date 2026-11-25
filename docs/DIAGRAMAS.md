# Radar de Licitações SisnacMed: diagramas do sistema

Este documento reúne os diagramas do Radar em dois níveis de leitura. A Parte A é destinada à equipe de tecnologia e descreve componentes, rotas, tabelas e serviços externos. A Parte B é destinada a leitores sem formação técnica e explica o funcionamento em linguagem simples. Todos os elementos representados correspondem ao código da branch `main`; componentes implementados e não ativos estão indicados com contorno tracejado.

## Sumário

- [Parte A. Visão técnica](#parte-a-visão-técnica)
  - [A1. Arquitetura de componentes](#a1-arquitetura-de-componentes)
  - [A2. Sequência da coleta semanal](#a2-sequência-da-coleta-semanal)
  - [A3. Sequência da página do edital](#a3-sequência-da-página-do-edital)
- [Parte B. Visão para leitores não técnicos](#parte-b-visão-para-leitores-não-técnicos)
  - [B1. Do portal do governo à tela da equipe](#b1-do-portal-do-governo-à-tela-da-equipe)
  - [B2. Como funciona a inteligência neuro-simbólica](#b2-como-funciona-a-inteligência-neuro-simbólica)
- [Estado dos componentes de busca vetorial](#estado-dos-componentes-de-busca-vetorial)

---

## Parte A. Visão técnica

### A1. Arquitetura de componentes

```mermaid
---
config:
  flowchart:
    wrappingWidth: 340
---
flowchart TB
  classDef ext fill:#F4F6F5,stroke:#5B6B60,color:#0F2416
  classDef vercel fill:#FFFFFF,stroke:#0F2416,color:#0F2416
  classDef db fill:#E8F1E6,stroke:#3C8043,color:#0F2416
  classDef ui fill:#3C8043,stroke:#0F2416,color:#FFFFFF
  classDef ai fill:#FFF6E8,stroke:#B5781F,color:#3D2A0A
  classDef off fill:#FFFFFF,stroke:#9AA39D,color:#6B746E,stroke-dasharray:5 4

  subgraph UI["Interface · React 19 no navegador"]
    P1["Painel · Oportunidades · Triagem<br/>Mapa de termos · Conectores · Settings"]:::ui
    P2["Página do edital<br/>PDF com marcações, resumo,<br/>Pergunte sobre o edital, envio de PDF"]:::ui
  end

  subgraph VER["Vercel · Next.js 16 · Node.js 22 · região gru1"]
    COL["Coleta<br/>Vercel Cron segunda 09:00 UTC<br/>/api/scheduled/ingestion · /api/ingestion/sync<br/>ingestion.ts · neuro/* · triage-run.ts · rescore.ts"]:::vercel
    API["API do painel<br/>/api/opportunities · /api/dashboard · /api/terms/*<br/>/api/triage/run · /api/connectors · /api/health/connectors"]:::vercel
    DOCS["API do edital<br/>/api/opportunities/[id]/files · /documents<br/>/upload · /upload/complete · /ask"]:::vercel
  end

  subgraph SUPA["Supabase"]
    DB[("PostgreSQL 16 + pgvector<br/>licitacoes · licitacao_segmentos · mapa_termos<br/>segmentos · conectores_fonte · sync_runs<br/>edital_documentos · edital_chunks<br/>licitacoes_avaliacoes · licitacoes_itens")]:::db
    ST[("Storage<br/>bucket privado licitacoes")]:::db
  end

  subgraph EXT["Serviços externos"]
    PNCP["PNCP<br/>API de consulta · arquivos e itens"]:::ext
    HAIKU["Claude Haiku 5.5<br/>classificação e triagem"]:::ai
    EMB["Embeddings Voyage ou OpenAI<br/>implementado, não ativo"]:::off
    ORG["Sistema de compras do órgão<br/>linkSistemaOrigem"]:::ext
    OPUS["Claude Opus 5.5<br/>resumo e perguntas"]:::ai
  end

  P1 <-->|"HTTPS JSON"| API
  P2 <-->|"HTTPS JSON e arquivos"| DOCS
  P2 -. "sem anexo no PNCP" .-> ORG
  COL -->|"editais, itens"| PNCP
  COL -->|"leitura semântica"| HAIKU
  COL -. "modo alternativo" .-> EMB
  COL -->|"service_role"| DB
  API -->|"service_role · RPC filtrar_oportunidades"| DB
  DOCS -->|"anexos"| PNCP
  DOCS --> DB
  DOCS -->|"URL assinada"| ST
  DOCS -->|"documentos completos"| OPUS
```

| Camada | Componentes | Observações |
|---|---|---|
| Interface | Next.js 16 (App Router), React 19, pdfjs-dist 4.10, Recharts | Sem login. O navegador não acessa o banco nem a API de IA |
| Execução | Vercel, região `gru1` (São Paulo), `vercel.json` com `regions` e `crons` | Funções de até 300 s. A região reduz falhas na API de arquivos e itens do PNCP |
| Coleta | `app/api/scheduled/ingestion`, `app/api/ingestion/sync`, `lib/server/ingestion.ts`, `lib/server/neuro/*`, `triage-run.ts`, `rescore.ts` | Lotes encadeados com teto `RADAR_MAX_LOTES` (padrão 40) |
| Persistência | Supabase PostgreSQL 16 com `pgcrypto` e `vector`; Storage com bucket privado `licitacoes` | Acesso exclusivo pela credencial de serviço no servidor |
| IA | Claude Haiku 5.5 (classificação e triagem), Claude Fable 5.2 (`CLAUDE_MODEL`, análise documental; reserva Claude Opus 5.5) | Embeddings Voyage ou OpenAI implementados como provedor alternativo, não ativos |

### A2. Sequência da coleta semanal

```mermaid
sequenceDiagram
  autonumber
  participant CR as Vercel Cron
  participant LT as /api/scheduled/ingestion
  participant DB as Supabase (PostgreSQL)
  participant PC as PNCP · consulta
  participant HK as Claude Haiku 5.5
  participant PI as PNCP · itens

  CR->>LT: GET lote=1 · Bearer CRON_SECRET · segunda 09:00 UTC
  LT->>DB: lê cursores (conectores_fonte), mapa_termos e segmentos
  LT->>DB: abre sync_runs com status "executando"
  loop Modalidades 6, 8, 4, 7, 5 · uma página por vez, pausa de 1,2 s
    LT->>PC: GET /contratacoes/proposta?dataFinal=hoje+15d&pagina=N&tamanhoPagina=50
    PC-->>LT: editais com proposta aberta (HTTP 429: retoma no próximo lote)
  end
  LT->>LT: regras simbólicas por segmento (âncora, contexto, exclusão) e pré-filtro
  LT->>HK: objeto + perfis dos 7 segmentos (lotes de 30, prompt com cache)
  HK-->>LT: aderência de 0 a 1 por segmento + motivo
  opt Zona cinzenta (aderência entre 0,30 e 0,63), até 40 editais por lote
    LT->>PI: GET /orgaos/{cnpj}/compras/{ano}/{seq}/itens
    PI-->>LT: itens da contratação
    LT->>HK: nova leitura com os itens
    HK-->>LT: aderência revista
  end
  LT->>LT: score.ts calcula nota e decisão (relevante, revisar, descartar)
  LT->>DB: upsert em licitacoes e licitacao_segmentos (só relevante ou revisar)
  LT->>DB: grava avaliações e itens (auxiliar), cursores e sync_runs "concluida"
  LT->>HK: triage-run.ts lê a fila pendente com o tempo restante
  alt Varredura incompleta e lote < 40
    LT->>LT: pausa de 20 s e dispara o lote N+1
  else Varredura concluída
    LT->>DB: rescore.ts recalcula a base com o vocabulário atual
  end
```

Parâmetros principais: horizonte de encerramento de 15 dias, 50 registros por página, uma página por vez com pausa de 1,2 s, zona cinzenta entre 0,30 e 0,63, teto de 40 editais com leitura de itens por lote e corte de gravação `RADAR_CORTE_MINIMO` (padrão 50) no caminho de regras. Edital sem leitura semântica no tempo do lote, mas com âncora literal, segue pelo motor de regras v3.

### A3. Sequência da página do edital

```mermaid
sequenceDiagram
  autonumber
  actor US as Usuário
  participant PG as Página do edital (navegador)
  participant AP as API do edital (Vercel)
  participant PA as PNCP · arquivos
  participant ST as Supabase Storage
  participant DB as Supabase (PostgreSQL)
  participant OP as Claude Opus 5.5

  US->>PG: abre o edital
  PG->>AP: GET /api/opportunities/[id]/files
  AP->>PA: lista arquivos (CNPJ, ano e sequencial do numeroControlePNCP)
  alt PNCP responde
    PA-->>AP: lista de documentos
    PG->>AP: GET /files/[seq] (proxy restrito a domínios do PNCP)
    AP-->>PG: PDF original, exibido com pdfjs
    US->>PG: Ler anexos
    PG->>AP: POST /documents
    AP->>PA: baixa PDF ou DOCX
    AP->>ST: salva em pncp/{id}/{sha256}
    AP->>DB: edital_documentos + edital_chunks (1.000 tokens, página e seção) + evidências
  else PNCP indisponível ou sem anexo
    PG-->>US: botão "abrir no sistema do órgão" (linkSistemaOrigem)
    US->>PG: envia o PDF baixado
    PG->>AP: POST /upload
    AP-->>PG: URL assinada
    PG->>ST: envio direto ao bucket (upload/{id}/…, até 20 MB)
    PG->>AP: POST /upload/complete
    AP->>DB: edital_documentos + edital_chunks + evidências
  end
  Note over PG: Marcações em vermelho dos termos rodam no navegador, sem IA
  US->>PG: Resumir edital ou Pergunte sobre o edital (com as 6 trocas anteriores)
  PG->>AP: POST /ask
  AP->>ST: baixa até 10 documentos (cerca de 22 MB)
  AP->>OP: documentos completos + pergunta, citações habilitadas
  OP-->>AP: resposta com citações (documento, página, trecho)
  AP-->>PG: resposta e citações clicáveis
```

---

## Parte B. Visão para leitores não técnicos

### B1. Do portal do governo à tela da equipe

```mermaid
---
config:
  flowchart:
    wrappingWidth: 340
---
flowchart LR
  classDef step fill:#FFFFFF,stroke:#3C8043,stroke-width:2px,color:#0F2416
  classDef ai fill:#FFF6E8,stroke:#B5781F,stroke-width:2px,color:#3D2A0A
  classDef ui fill:#3C8043,stroke:#0F2416,stroke-width:2px,color:#FFFFFF

  A["1 · PNCP<br/><br/>Portal do governo onde<br/>todos os órgãos publicam<br/>suas licitações"]:::step
  B["2 · API<br/><br/>A porta de consulta do PNCP.<br/>O Radar pede a lista de editais<br/>e recebe os dados prontos"]:::step
  C["3 · Vercel<br/><br/>O servidor na nuvem onde o<br/>Radar funciona. Toda segunda,<br/>às 6h, busca os editais sozinho"]:::step
  D["Claude<br/><br/>A inteligência artificial que<br/>lê cada edital e diz se ele<br/>serve para a SisnacMed"]:::ai
  E["4 · Supabase<br/><br/>O banco de dados que guarda<br/>os editais aprovados e<br/>os arquivos em PDF"]:::step
  F["5 · Interface<br/><br/>O site que a equipe abre<br/>para ver, filtrar e analisar<br/>as oportunidades"]:::ui

  A -->|"publica"| B
  B -->|"entrega os editais"| C
  C <-->|"pede a leitura"| D
  C -->|"guarda só o que interessa"| E
  E -->|"mostra"| F
```

| Peça | O que é | Papel no Radar |
|---|---|---|
| PNCP | Portal Nacional de Contratações Públicas, onde os órgãos públicos de todo o país são obrigados a publicar suas licitações | Fonte única dos editais |
| API | Interface de programação: uma porta pela qual um sistema pede informações a outro e recebe a resposta em formato padronizado, sem precisar abrir o site | O Radar consulta a API pública do PNCP para receber a lista de editais com proposta aberta |
| Vercel | Plataforma de hospedagem na nuvem. Mantém o Radar funcionando 24 horas por dia, sem depender de nenhum computador da empresa, e executa tarefas agendadas | Roda o site e faz a coleta automática toda segunda-feira às 6h (horário de Brasília) |
| Claude | Modelo de inteligência artificial da Anthropic | Lê cada edital e avalia se ele corresponde a algum dos 7 segmentos; depois responde perguntas sobre o edital |
| Supabase | Banco de dados na nuvem com área de arquivos | Guarda os editais aprovados, o vocabulário da equipe e os PDFs |
| Interface | O site que a equipe acessa pelo navegador | Painel, lista de oportunidades, triagem e página de cada edital |

### B2. Como funciona a inteligência neuro-simbólica

```mermaid
---
config:
  flowchart:
    wrappingWidth: 340
---
flowchart TB
  classDef step fill:#FFFFFF,stroke:#3C8043,stroke-width:2px,color:#0F2416
  classDef neural fill:#FFF6E8,stroke:#B5781F,stroke-width:2px,color:#3D2A0A
  classDef rule fill:#E8F1E6,stroke:#0F2416,stroke-width:2px,color:#0F2416
  classDef ok fill:#3C8043,stroke:#0F2416,color:#FFFFFF
  classDef rev fill:#96B792,stroke:#0F2416,color:#0F2416
  classDef no fill:#F3E3E1,stroke:#9B3B30,color:#5A1F18
  classDef off fill:#FFFFFF,stroke:#9AA39D,color:#6B746E,stroke-dasharray:5 4

  subgraph P1["Parte 1 · Encontrar os editais certos (toda segunda-feira)"]
    E1["Edital novo no PNCP<br/>texto do objeto da compra"]:::step
    N1["Lado neural · a IA entende o sentido<br/>O Claude compara o edital com a descrição<br/>de cada um dos 7 segmentos e dá uma nota<br/>de aderência de 0 a 1"]:::neural
    G1{"Nota entre<br/>0,30 e 0,63?<br/>(dúvida)"}:::step
    I1["Busca a lista de itens<br/>do edital no PNCP<br/>e a IA lê de novo"]:::neural
    S1["Lado simbólico · regras da equipe<br/>Âncora: palavra que confirma (soma até 15)<br/>Contexto: palavra que reforça (soma até 10)<br/>Exclusão: palavra que derruba a nota"]:::rule
    C1["Nota final de 0 a 100<br/>entendimento da IA (até 80)<br/>+ âncora + contexto"]:::step
    R1["Relevante<br/>65 ou mais"]:::ok
    R2["Revisar<br/>45 a 64"]:::rev
    R3["Descartar<br/>não é guardado"]:::no
    E1 --> N1 --> G1
    G1 -->|"sim"| I1 --> S1
    G1 -->|"não"| S1
    S1 --> C1
    C1 --> R1 & R2 & R3
  end

  subgraph P2["Parte 2 · Ler e conversar com o edital"]
    D1["PDF do edital<br/>vindo do PNCP ou enviado pela equipe"]:::step
    K1["Chunks · o texto é cortado em trechos<br/>de cerca de 1.000 tokens, com página e seção"]:::step
    M1["Marcações em vermelho<br/>os termos do Mapa aparecem destacados<br/>no PDF, sem uso de IA"]:::rule
    EV["Evidências<br/>trechos que contêm termos do Mapa<br/>viram prova na página do edital"]:::rule
    Q1["Pergunte sobre o edital<br/>perguntas, dúvidas ou sugestões<br/>ex.: qual o prazo de entrega?"]:::step
    A1["O Claude lê o edital inteiro<br/>e responde citando documento,<br/>página e trecho de origem"]:::neural
    V1["Previsto, não ativo hoje<br/>Embeddings: cada trecho vira um vetor numérico<br/>RAG vetorial: a busca escolhe só os trechos<br/>mais parecidos com a pergunta"]:::off
    D1 --> M1
    D1 --> K1 --> EV
    D1 --> A1
    Q1 --> A1
    K1 -.->|"etapa futura"| V1
    V1 -.-> A1
  end

  R1 & R2 -->|"aparece no painel"| D1
```

| Conceito | Explicação | Situação no Radar |
|---|---|---|
| Neural | Parte que entende o sentido do texto, mesmo quando o edital não usa as palavras esperadas | Ativa: o Claude Haiku compara o edital com os perfis dos 7 segmentos (319 descrições fixas no código, mais os termos ativos do Mapa de termos) |
| Simbólico | Regras explícitas definidas pela equipe comercial: palavras que confirmam, reforçam ou excluem | Ativa: Mapa de termos, com âncoras, contextos e exclusões por segmento |
| Chunk | Trecho do documento. O edital é dividido em pedaços menores para ser processado e localizado | Ativo: trechos de cerca de 1.000 tokens com sobreposição de 150, guardados com página e seção |
| Embedding | Representação numérica do significado de um texto, que permite medir semelhança entre textos | Implementado, não ativo (ver seção seguinte) |
| RAG | Geração aumentada por recuperação: a IA responde com base em documentos recuperados, e não na própria memória | Ativo na forma de documento integral: o Claude Opus recebe o edital completo guardado no Storage e responde com citação de página e trecho. A recuperação seletiva de trechos por vetor não está ativa |

---

## Estado dos componentes de busca vetorial

| Componente | Situação | Evidência no código |
|---|---|---|
| Provedor de embeddings (`lib/server/neuro/embeddings.ts`) | Implementado, não ativo | Com `ANTHROPIC_API_KEY` cadastrada, `semanticProvider()` escolhe o Claude. O modo vetorial só é usado com `RADAR_SEMANTICA=embeddings` e `VOYAGE_API_KEY` ou `OPENAI_API_KEY` |
| Coluna `edital_chunks.embedding` (1024 dimensões, índice HNSW) | Criada, não preenchida | `documents.ts` grava os trechos sem vetor |
| Funções `match_edital_chunks`, `buscar_chunks_hibrido`, `buscar_itens_hibrido` | Criadas no banco, sem chamada no código | Nenhuma rota da aplicação as utiliza |
| Resumo e perguntas | Documento integral com citações nativas do Claude | `lib/server/claude.ts`, até 10 documentos e cerca de 22 MB por consulta |

A ativação da busca vetorial exige a credencial de um provedor de embeddings, a geração dos vetores dos termos, itens e trechos já armazenados e a alteração da rota `/ask` para recuperar trechos antes de consultar o modelo.
