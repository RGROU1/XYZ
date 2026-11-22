# Radar de Licitações SisnacMed

Painel web que coleta licitações abertas no PNCP, pontua cada edital contra o vocabulário dos sete segmentos da SisnacMed e mostra o documento original com as palavras-chave marcadas.

Stack: Next.js, Supabase/PostgreSQL, Vercel e API do Claude (modelo `claude-opus-5-5`) para o resumo e as perguntas sobre os anexos do edital, com citação de documento e página.

O painel é público, sem login. As chaves ficam só no servidor. (definir)

## Sumário

1. [O que o sistema faz](#o-que-o-sistema-faz)
2. [Arquitetura](#arquitetura)
3. [Variáveis de ambiente](#variáveis-de-ambiente)
4. [Banco de dados](#banco-de-dados)
5. [Deploy na Vercel](#deploy-na-vercel)
6. [Rodar em desenvolvimento](#rodar-em-desenvolvimento)
7. [Roteiro de teste](#roteiro-de-teste)
8. [Como a aderência é calculada](#como-a-aderência-é-calculada)
9. [Limitações conhecidas](#limitações-conhecidas)

## O que o sistema faz

| Tela | Função |
|---|---|
| Visão geral | Indicadores, gráfico por segmento e faixa de aderência, e a lista só das licitações com aderência as key words definidas com 80% ou mais |
| Oportunidades | Lista geral dos editais coletados, da maior para a menor aderência, com filtros de texto, região, UF, segmento, status e prazo |
| Triagem | Quadro com quatro colunas (Novas, Em análise, Aprovadas, Descartadas). Arraste o edital ou use "Mover para"; o descarte pede motivo |
| Detalhe do edital | Dados do PNCP, triagem (nova, em análise, aprovada, descartada com motivo), arquivos publicados e o PDF original página por página, com marcações e busca de termos |
| Mapa de termos | Cadastro, importação e ativação do vocabulário por segmento. O botão **Recalcular aderência** aplica o vocabulário atual a todos os editais já coletados |
| Conectores | Estado do PNCP, do banco e da IA, histórico de coletas e coleta manual |
| Settings | Links de acesso para a TI (GitHub, Supabase, Vercel) e a Metodologia do Radar |

## Arquitetura

- **Next.js 16** (App Router) com rotas de API no próprio projeto. Node.js 22 ou superior, pnpm 11.25.
- **Supabase (PostgreSQL)** guarda licitações, segmentos, vocabulário, evidências e triagem. O acesso é feito só pelo servidor, com `service_role`.
- **PNCP**: API pública de consulta. Detalhes e rotas verificadas em [docs/PNCP.md](docs/PNCP.md).
- **Vercel**: hospedagem e coleta agendada (`vercel.json`, duas vezes por dia: 7h e 13h de Brasília).
- **PDF.js** (`pdfjs-dist`) desenha o PDF original no navegador. O arquivo passa por um proxy do servidor (`/api/opportunities/[id]/files/[seq]`) que só aceita domínios do PNCP e limita o tamanho a 50 MB.

## Variáveis de ambiente

Modelo em [.env.example](.env.example).

| Variável | Obrigatória | Uso |
|---|---|---|
| `SUPABASE_URL` | Sim | Endereço do projeto Supabase (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Sim | Chave de serviço. Só no servidor, nunca no navegador |
| `CRON_SECRET` | Sim, para a coleta automática | A Vercel envia `Authorization: Bearer <CRON_SECRET>` para `/api/scheduled/ingestion` |
| `ANTHROPIC_API_KEY` | Não | Só para "Resumir edital" e "Perguntar com IA". Sem ela, o resto do painel funciona. Criar em console.anthropic.com |
| `CLAUDE_MODEL` | Não | Troca o modelo usado na leitura dos anexos. Padrão: `claude-opus-5-5` |

Na Vercel, cadastre as variáveis em **Settings → Environment Variables** para **Production** e **Preview**. Depois de alterar, faça um novo deploy (Deployments → Redeploy): a Vercel só aplica valores novos num deploy novo.

`SUPABASE_SERVICE_ROLE_KEY` deve ser a chave **secret** do projeto (`sb_secret_…`) ou a `service_role` legada. A chave `anon`/`publishable` é recusada pelo banco com erro 401, e o painel mostra "Não foi possível carregar os dados".

## Banco de dados

Aplique os arquivos em ordem no SQL Editor do Supabase (ou com `supabase db push`):

1. `supabase/migrations/20261121000000_baseline.sql`: tabelas, funções de filtro e índices. Só em projeto novo.
2. `supabase/migrations/20261121200901_motor_v2.sql`: vocabulário por tipo (âncora, contexto, exclusão), motivo de descarte e cópia de segurança do vocabulário anterior.
3. `supabase/migrations/20261121200959_seed_vocabulario_revisado.sql`: marcador da carga do vocabulário revisado (já aplicada em produção).
4. `supabase/seed.sql`: segmentos e vocabulário revisado. Pode ser executado de novo sem duplicar termos.

As versões dos arquivos são as mesmas registradas no histórico do banco de produção. Com a integração GitHub do Supabase ligada (Deploy to production), cada merge na `main` aplica apenas as migrações novas. Toda mudança de banco deve entrar como um arquivo novo em `supabase/migrations/`, nunca editando um arquivo já aplicado. Faça backup antes de aplicar em um banco com dados reais.

## Deploy na Vercel

1. Importe o repositório na Vercel (framework Next.js, sem configuração extra).
2. Cadastre as variáveis de ambiente.
3. Aplique o banco.
4. Faça o deploy e abra **Conectores** para conferir PNCP e banco.
5. Na Visão geral, use **Sincronizar agora** para a primeira coleta. Depois disso, a coleta roda sozinha pelo Vercel Cron.

Cada pull request gera um preview próprio na Vercel. O preview usa as variáveis do ambiente **Preview**.

## Rodar em desenvolvimento

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local   # preencha os valores
pnpm dev                     # http://localhost:3000
```

Verificações (as mesmas da CI em `.github/workflows/ci.yml`):

```sh
pnpm typecheck
pnpm test
pnpm build
```

Também há um `Dockerfile` para hospedagem em container. Ele usa as mesmas variáveis.

## Roteiro de teste

1. **Coleta**: em Conectores ou na Visão geral, clique em Sincronizar agora. O total coletado e a data da última coleta devem mudar.
2. **Visão geral**: confira que a lista da direita só mostra editais com 80% ou mais. Clique numa faixa menor do gráfico: deve abrir Oportunidades já filtrada pelo segmento.
3. **Oportunidades**: filtre por segmento, UF e prazo. Abra um edital.
4. **Documento**: o PDF publicado no PNCP deve aparecer página por página, com as palavras-chave marcadas. Arquivos que não são PDF (ZIP, DOCX) mostram aviso e botão Baixar.
5. **Busca de termos**: digite um termo, como "prazo de entrega" ou "garantia". O Radar conta as ocorrências no documento aberto, marca cada uma em amarelo e lista as páginas. Clique num resultado para ir ao trecho.
6. **Triagem**: mude o status do edital e recarregue a página. O status deve permanecer. No descarte, escolha o motivo.
7. **Acurácia**: para um edital aprovado ou descartado, compare a aderência com a leitura do documento. Termos que geram falso positivo entram como "exclusão" no Mapa de termos.

## Como a aderência é calculada

Cada segmento tem três tipos de termo:

- **Âncora**: prova que o edital pede o produto.
- **Contexto**: reforça, mas vale metade de uma âncora. Sem nenhuma âncora, a aderência do segmento fica limitada a 25%.
- **Exclusão**: zera o segmento (por exemplo, serviços que não são da SisnacMed).

A aderência é um índice de 0 a 100 calculado sobre o objeto da compra e a informação complementar publicados no PNCP: `100 × (1 − e^(−E/3))`, em que E soma a especificidade dos termos encontrados. Não é probabilidade de vitória nem comprovação técnica. A regra está em `lib/server/scoring.ts`, com testes em `tests/scoring.test.cjs`.

Cada coleta (manual ou agendada) termina recalculando a aderência de toda a base com o vocabulário ativo. Depois de mudar termos, use **Recalcular aderência** no Mapa de termos para ver o efeito na hora.

A coleta busca editais com proposta aberta e encerramento nos próximos 15 dias, continuando de onde parou a cada rodada.

## Limitações conhecidas

- A busca de termos procura no texto do PDF. PDFs escaneados (imagem, sem camada de texto) não têm texto para buscar. Nesses casos, use o download.
- "Resumir edital" e "Perguntar com IA" enviam os anexos completos (até 10 arquivos e cerca de 22 MB por consulta) à API do Claude. Arquivos acima do limite ficam de fora e a resposta avisa quais foram.
- A coluna `embedding` e a função `match_edital_chunks` do schema não são mais usadas; ficaram no banco para não exigir migração.
- O painel é público: qualquer pessoa com o endereço consegue ver e mudar a triagem.
