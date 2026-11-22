# Entrega para a TI: instalação passo a passo e checklist

Guia para quem vai assumir o Radar de Licitações SisnacMed. Ele parte do convite no GitHub e termina com o sistema no ar, coletando sozinho. Não exige conhecimento prévio do projeto. Para entender o produto e o algoritmo, leia o [README](../README.md).

**Tempo estimado:** 1 a 2 horas, mais o tempo da primeira coleta.

## Sumário

1. [O que você vai precisar](#1-o-que-você-vai-precisar)
2. [Acessar o repositório e fazer o fork](#2-acessar-o-repositório-e-fazer-o-fork)
3. [Criar o banco no Supabase](#3-criar-o-banco-no-supabase)
4. [Criar a chave da API do Claude](#4-criar-a-chave-da-api-do-claude)
5. [Gerar o CRON_SECRET](#5-gerar-o-cron_secret)
6. [Publicar na Vercel](#6-publicar-na-vercel)
7. [Conferir e rodar a primeira coleta](#7-conferir-e-rodar-a-primeira-coleta)
8. [Rodar no computador (opcional)](#8-rodar-no-computador-opcional)
9. [Checklist de entrega](#9-checklist-de-entrega)
10. [Problemas comuns](#10-problemas-comuns)

---

## 1. O que você vai precisar

| Item | Onde | Observação |
|---|---|---|
| Conta no GitHub | github.com | Para receber o convite e fazer o fork |
| Conta no Supabase | supabase.com | Plano gratuito serve para começar |
| Conta na Vercel | vercel.com | A coleta roda em funções de até 300 s; confira se o plano escolhido permite essa duração e Cron Jobs |
| Conta na Anthropic | console.anthropic.com | Chave da API do Claude, com crédito ou cartão cadastrado |
| Node.js 22+ e pnpm 11.25 | Só para rodar localmente (passo 8) | `corepack enable` instala o pnpm certo |

Guarde as chaves geradas num cofre de senhas. Nenhuma delas vai para o código.

## 2. Acessar o repositório e fazer o fork

1. Aceite o convite de colaborador que chegou por e-mail (ou em github.com/notifications).
2. Abra o repositório `RGROU1/Radar-Licita-es-SisnacMed`.
3. Clique em **Fork** (canto superior direito) → escolha a conta ou organização da SisnacMed como dono → **Create fork**. O fork de um repositório privado continua privado.
4. A partir daqui, todo o trabalho é feito no fork. A branch principal é `main`.

> **Atenção:** no GitHub, o fork de um repositório privado fica ligado ao original. Se o acesso de colaborador for removido, o fork pode ser apagado junto. Para a SisnacMed ter uma cópia independente, crie um repositório privado vazio na organização (sem README) e espelhe o código:
>
> ```sh
> git clone --bare https://github.com/RGROU1/Radar-Licita-es-SisnacMed.git
> cd Radar-Licita-es-SisnacMed.git
> git push --mirror https://github.com/<organizacao>/<novo-repositorio>.git
> ```
>
> Depois use o novo repositório no lugar do fork em todos os passos seguintes.

## 3. Criar o banco no Supabase

### 3.1 Projeto

1. supabase.com → **New project**. Escolha a organização, um nome (ex.: `radar-licitacoes`), uma senha forte para o banco e a região **South America (São Paulo)**.
2. Aguarde o projeto ficar pronto (1 a 2 minutos).

### 3.2 Aplicar os scripts, em ordem

1. No menu lateral, abra **SQL Editor** → **New query**.
2. Para cada arquivo abaixo, nesta ordem: abra o arquivo no GitHub, clique em **Raw**, copie todo o conteúdo, cole no SQL Editor e clique em **Run**. Espere "Success" antes de passar ao próximo.

| Ordem | Arquivo |
|---|---|
| 1 | `supabase/migrations/20261121000000_baseline.sql` |
| 2 | `supabase/migrations/20261121200901_motor_v2.sql` |
| 3 | `supabase/migrations/20261121200959_seed_vocabulario_revisado.sql` |
| 4 | `supabase/migrations/20261121211500_endurece_funcoes.sql` |
| 5 | `supabase/migrations/20261122150000_motor_regras_v3.sql` |
| 6 | `supabase/migrations/20261122195900_normaliza_grupos.sql` |
| 7 | `supabase/migrations/20261122200000_neuro_simbolico.sql` |
| 8 | `supabase/seed.sql` |

Alternativa com a Supabase CLI: `supabase link --project-ref <ref>` e depois `supabase db push`, seguido do `seed.sql` no SQL Editor.

> O arquivo 1 é executado **uma única vez**. Os demais podem ser repetidos sem efeito colateral.

### 3.3 Conferir

Rode no SQL Editor:

```sql
select (select count(*) from segmentos) as segmentos,          -- esperado: 7
       (select count(*) from mapa_termos) as termos,            -- esperado: 251
       (select count(*) from conectores_fonte) as conectores,   -- esperado: 1
       (select count(*) from storage.buckets where id = 'licitacoes') as bucket; -- esperado: 1
```

### 3.4 Copiar o endereço e a chave

1. **Project Settings → Data API** (ou **API**): copie a **Project URL** → será `SUPABASE_URL`.
2. **Project Settings → API Keys**: na aba de chaves secretas, crie ou copie uma **secret key** (`sb_secret_…`) → será `SUPABASE_SERVICE_ROLE_KEY`.
   - Não use a chave `publishable`/`anon`: o banco a recusa e o painel mostra "Não foi possível carregar os dados".

## 4. Criar a chave da API do Claude

1. console.anthropic.com → **API Keys** → **Create Key**. Nome sugerido: `radar-licitacoes-producao`.
2. Copie a chave (`sk-ant-…`) → será `ANTHROPIC_API_KEY`.
3. Em **Billing**, confirme que há crédito. Sem crédito, a leitura semântica falha e a coleta grava só editais com termo âncora literal.
4. Recomendado: defina um limite de gasto mensal em **Limits**.

## 5. Gerar o CRON_SECRET

Qualquer texto aleatório longo. No terminal:

```sh
openssl rand -hex 32
```

Copie o resultado → será `CRON_SECRET`.

## 6. Publicar na Vercel

1. vercel.com → **Add New… → Project** → **Import Git Repository** → escolha o fork. Se o fork não aparecer, clique em **Adjust GitHub App Permissions** e libere o repositório.
2. Framework: **Next.js** (detectado sozinho). Não altere comandos de build.
3. Antes de clicar em Deploy, abra **Environment Variables** e cadastre, marcando **Production** e **Preview**:

   | Nome | Valor |
   |---|---|
   | `SUPABASE_URL` | passo 3.4 |
   | `SUPABASE_SERVICE_ROLE_KEY` | passo 3.4 |
   | `ANTHROPIC_API_KEY` | passo 4 |
   | `CRON_SECRET` | passo 5 |

   As demais variáveis são opcionais e estão descritas no README, seção 10.
4. Clique em **Deploy** e aguarde (2 a 4 minutos).
5. Em **Settings → Cron Jobs**, confirme que aparece `/api/scheduled/ingestion` com agenda `0 9 * * 1` (segunda-feira, 6h de Brasília).
6. Em **Settings → Domains**, anote o domínio de produção (ex.: `radar-sisnacmed.vercel.app`) ou configure um domínio próprio.

> Sempre que mudar uma variável de ambiente, faça **Deployments → ⋯ → Redeploy**. A Vercel só aplica valores novos num deploy novo.

## 7. Conferir e rodar a primeira coleta

1. Abra o domínio de produção. A Visão geral deve abrir sem erro (vazia, porque ainda não há editais).
2. Vá em **Conectores**. PNCP, banco e IA devem aparecer conectados. Se algum estiver em erro, veja a seção 10.
3. Clique em **Sincronizar agora**. Um lote leva até 5 minutos. Ao terminar, o histórico mostra uma mensagem como "Motor neuro-simbólico (claude): N retornados em X páginas; Y candidatos lidos pelo contexto…; Z gravados com nota >= 50".
4. Abra **Oportunidades**: os editais gravados aparecem do maior para o menor.
5. Abra um edital: confira a nota, a evidência "Leitura semântica (IA)", o documento original e o botão **Resumir edital**.
6. Para testar a coleta agendada sem esperar a segunda-feira:

   ```sh
   curl -H "Authorization: Bearer <CRON_SECRET>" "https://<dominio>/api/scheduled/ingestion"
   ```

   A resposta traz `"ok": true`, o número do lote e `proximo_lote` quando a varredura continua. Acompanhe os lotes seguintes em **Conectores** ou em **Vercel → Logs**.

## 8. Rodar no computador (opcional)

```sh
git clone https://github.com/<sua-conta>/<fork>.git
cd <fork>
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env.local      # preencha as 4 variáveis obrigatórias
pnpm dev                        # http://localhost:3000
```

Verificações antes de qualquer pull request (as mesmas da CI):

```sh
pnpm typecheck && pnpm test && pnpm build
```

Recomendação: use um projeto Supabase separado para desenvolvimento, para não misturar dados de teste com os de produção.

## 9. Checklist de entrega

### Repositório

- [ ] Convite aceito e fork criado na conta/organização da SisnacMed
- [ ] CI do GitHub (aba **Actions**) verde no fork: typecheck, 58 testes e build
- [ ] Nenhum segredo no código: `.env.example` sem valores; `.env*` no `.gitignore`

### Banco (Supabase)

- [ ] Projeto criado na região São Paulo
- [ ] 8 scripts aplicados em ordem, sem erro
- [ ] Conferência do passo 3.3: 7 segmentos, 251 termos, 1 conector, 1 bucket
- [ ] Secret key criada e guardada no cofre

### Aplicação (Vercel)

- [ ] Projeto importado do fork, deploy de produção concluído
- [ ] 4 variáveis obrigatórias cadastradas em Production e Preview
- [ ] Cron Job `/api/scheduled/ingestion` visível, agenda `0 9 * * 1`
- [ ] Plano da Vercel permite funções de 300 s

### Funcionamento

- [ ] Conectores: PNCP, banco e IA conectados
- [ ] Primeira coleta manual concluída, com editais gravados
- [ ] Coleta agendada testada com `curl` e lotes encadeados aparecendo no histórico
- [ ] Página do edital: documento abre, termos marcados, "Resumir edital" responde com citação de página
- [ ] Triagem: mudar o status de um edital e recarregar a página mantém o status
- [ ] Mapa de termos: criar, desativar e apagar um termo de teste

### Segurança e operação

- [ ] Chaves novas geradas para este ambiente (Supabase, Anthropic, `CRON_SECRET`); chaves de ambientes anteriores revogadas
- [ ] Limite de gasto mensal configurado na Anthropic
- [ ] Decisão registrada sobre o acesso ao painel: público (padrão) ou protegido (Vercel Deployment Protection ou autenticação)
- [ ] Responsável definido para acompanhar a coleta de segunda-feira e manter o Mapa de termos
- [ ] Tabelas `*_backup_*` revisadas (podem ser apagadas depois de validado o ambiente)

## 10. Problemas comuns

| Sintoma | Causa provável | Solução |
|---|---|---|
| "Não foi possível carregar os dados" | `SUPABASE_SERVICE_ROLE_KEY` errada (chave `anon`/`publishable` ou chave revogada) | Cadastrar a secret key do passo 3.4 e fazer Redeploy |
| "Supabase ainda não configurado" | Variável ausente no ambiente | Conferir nome e ambiente (Production/Preview) das variáveis; Redeploy |
| "O conector PNCP não está registrado" | Script 1 não aplicado | Aplicar `20261121000000_baseline.sql` |
| IA em erro em Conectores | `ANTHROPIC_API_KEY` ausente, inválida ou sem crédito | Conferir a chave e o crédito na Anthropic; Redeploy |
| Coleta grava poucos editais e a mensagem cita "erro da IA" | Falha na API do Claude (crédito, limite de uso) | Conferir Billing e Limits na Anthropic; os editais pendentes são lidos na próxima coleta |
| "Já existe uma coleta em andamento" | Um lote ainda está rodando | Aguardar alguns minutos. Se a linha ficou presa como `executando` em `sync_runs` por mais de 10 minutos, atualizar o `status` dela para `erro` |
| "O PNCP está limitando as consultas (HTTP 429)" | Limite do PNCP | Nada a fazer; a coleta continua no lote seguinte |
| Coleta agendada responde 401 | `CRON_SECRET` diferente do cadastrado | Conferir a variável; Redeploy |
| Lotes não se encadeiam | Domínio de produção protegido ou ausente | Conferir Deployment Protection na Vercel; ou definir `RADAR_BASE_URL` com o domínio público |
| Termo novo não muda a nota de editais já gravados | Editais do motor neuro-simbólico só são reavaliados na coleta | Esperar a próxima coleta ou rodar **Sincronizar agora** |
