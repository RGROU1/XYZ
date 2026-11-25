-- Registro de cada pergunta ou resumo feito ao Claude na página do edital: modelo, tokens, custo estimado
-- e quantos trechos do edital foram enviados. Serve para acompanhar o gasto e aplicar o limite diário
-- (variável CLAUDE_LIMITE_DIARIO_USD). Acesso só pelo servidor (service role); sem leitura pública.
create table if not exists public.edital_perguntas (
  id uuid primary key default gen_random_uuid(),
  licitacao_id uuid references public.licitacoes(id) on delete set null,
  modo text not null check (modo in ('pergunta', 'resumo')),
  pergunta text not null,
  modelo text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  custo_usd numeric(10, 4) not null default 0,
  trechos_enviados integer,
  trechos_total integer,
  duracao_ms integer,
  created_at timestamptz not null default now()
);

create index if not exists edital_perguntas_created_at_idx on public.edital_perguntas (created_at desc);
create index if not exists edital_perguntas_licitacao_idx on public.edital_perguntas (licitacao_id);

alter table public.edital_perguntas enable row level security;
revoke all on public.edital_perguntas from anon, authenticated;
