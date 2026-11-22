-- Metodologia neuro-simbólica (busca híbrida pgvector + tsvector com RRF k=60, avaliação por item e segmento).
-- NÃO aplicado: exige OK escrito do Rafael. Aplicar depois de 20261122150000_motor_regras_v3 e 20261122195900_normaliza_grupos.
-- Aditivo: nenhuma tabela é recriada, nenhuma coluna existente é apagada. public.mapa_termos continua sendo a fonte
-- dos termos (faz o papel de "sisnacmed_termos" do PDF) e public.licitacao_segmentos continua com aderencia_percentual.

-- 1. Termos: narrativa para embedding, vetor de 1024 dimensões e texto completo em português.
alter table public.mapa_termos add column if not exists texto_embedding text;
alter table public.mapa_termos add column if not exists embedding vector(1024);
alter table public.mapa_termos add column if not exists embedding_modelo text;
alter table public.mapa_termos add column if not exists fts_document tsvector
  generated always as (to_tsvector('portuguese'::regconfig, coalesce(termo, '') || ' ' || coalesce(texto_embedding, '') || ' ' || coalesce(observacao, ''))) stored;
create index if not exists idx_mapa_termos_embedding_hnsw on public.mapa_termos using hnsw (embedding vector_cosine_ops);
create index if not exists idx_mapa_termos_fts on public.mapa_termos using gin (fts_document);

-- 2. Itens das licitações (PNCP /v1/orgaos/{cnpj}/compras/{ano}/{seq}/itens). numero_item 0 = objeto do edital,
--    usado enquanto os itens não foram baixados, para todo edital ter ao menos um "item" avaliável.
create table if not exists public.licitacoes_itens (
  id uuid primary key default gen_random_uuid(),
  licitacao_id uuid not null references public.licitacoes(id) on delete cascade,
  pncp_id text not null,
  numero_item integer not null,
  descricao_item text not null,
  quantidade numeric,
  unidade text,
  valor_unitario_estimado numeric,
  valor_total_estimado numeric,
  material_ou_servico text,
  codigo_catalogo text,
  texto_busca text not null,
  embedding vector(1024),
  embedding_modelo text,
  fts_document tsvector generated always as (to_tsvector('portuguese'::regconfig, coalesce(texto_busca, ''))) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (licitacao_id, numero_item)
);
create index if not exists idx_itens_licitacao on public.licitacoes_itens (licitacao_id);
create index if not exists idx_itens_embedding_hnsw on public.licitacoes_itens using hnsw (embedding vector_cosine_ops);
create index if not exists idx_itens_fts on public.licitacoes_itens using gin (fts_document);
alter table public.licitacoes_itens enable row level security;

-- 3. Avaliação por licitação × segmento (score, decisão e explicação). licitacao_segmentos segue como resumo.
create table if not exists public.licitacoes_avaliacoes (
  licitacao_id uuid not null references public.licitacoes(id) on delete cascade,
  segmento_id text not null references public.segmentos(id) on update cascade on delete cascade,
  grupo_vocabulario_id text not null,
  pncp_id text not null,
  score_final integer not null check (score_final between 0 and 100),
  decisao text not null check (decisao in ('relevante', 'revisar', 'descartar')),
  regra text not null check (regra in ('sem_exclusao', 'exclusao_com_ancora', 'exclusao_sem_ancora')),
  score_semantico numeric not null default 0,
  score_ancora numeric not null default 0,
  score_contexto numeric not null default 0,
  score_bruto numeric not null default 0,
  similaridade numeric,
  termo_mais_similar text,
  ancoras_match text[] not null default '{}',
  contextos_match text[] not null default '{}',
  exclusoes_match text[] not null default '{}',
  melhor_item_id uuid references public.licitacoes_itens(id) on delete set null,
  itens_avaliados integer not null default 1,
  itens_relevantes integer not null default 0,
  justificativa_ia text,
  versao_motor text not null default 'neuro-simbolico-v1',
  avaliado_em timestamptz not null default now(),
  primary key (licitacao_id, segmento_id)
);
create index if not exists idx_avaliacoes_segmento on public.licitacoes_avaliacoes (segmento_id, decisao, score_final desc);
alter table public.licitacoes_avaliacoes enable row level security;

-- 4. Trechos dos anexos: 1024 dimensões (tabela vazia em 22/11/2026, nada a reprocessar) + texto completo.
drop index if exists public.idx_chunks_embedding_hnsw;
alter table public.edital_chunks alter column embedding type vector(1024) using null::vector(1024);
create index if not exists idx_chunks_embedding_hnsw on public.edital_chunks using hnsw (embedding vector_cosine_ops);
alter table public.edital_chunks add column if not exists fts_document tsvector
  generated always as (to_tsvector('portuguese'::regconfig, coalesce(secao, '') || ' ' || coalesce(conteudo, ''))) stored;
create index if not exists idx_chunks_fts on public.edital_chunks using gin (fts_document);

-- 5. Busca híbrida de itens: vetorial (cosseno, HNSW) + textual em português (GIN), unidas por RRF.
create or replace function public.buscar_itens_hibrido(
  query_embedding vector(1024),
  query_text text,
  match_count integer default 50,
  rrf_k integer default 60,
  somente_abertas boolean default true
)
returns table (item_id uuid, licitacao_id uuid, pncp_id text, numero_item integer, orgao_nome text, uf text, descricao_item text, objeto_edital text, similaridade_coseno double precision, score_rrf double precision)
language sql stable security invoker set search_path = public as $$
  with semantic as (
    select ranked.id, ranked.sim, row_number() over (order by ranked.dist) as rank
    from (
      select i.id, i.embedding <=> query_embedding as dist, 1 - (i.embedding <=> query_embedding) as sim
      from public.licitacoes_itens i
      join public.licitacoes l on l.id = i.licitacao_id
      where query_embedding is not null and i.embedding is not null and (not somente_abertas or l.data_encerramento > now())
      order by i.embedding <=> query_embedding
      limit match_count * 2
    ) ranked
  ),
  lexical as (
    select ranked.id, row_number() over (order by ranked.rank_cd desc) as rank
    from (
      select i.id, ts_rank_cd(i.fts_document, q) as rank_cd
      from public.licitacoes_itens i
      join public.licitacoes l on l.id = i.licitacao_id,
      websearch_to_tsquery('portuguese'::regconfig, coalesce(query_text, '')) q
      where i.fts_document @@ q and (not somente_abertas or l.data_encerramento > now())
      order by rank_cd desc
      limit match_count * 2
    ) ranked
  ),
  fused as (
    select coalesce(s.id, x.id) as id,
           coalesce(1.0 / (rrf_k + s.rank), 0) + coalesce(1.0 / (rrf_k + x.rank), 0) as score,
           s.sim
    from semantic s
    full outer join lexical x on x.id = s.id
  )
  select i.id, i.licitacao_id, i.pncp_id, i.numero_item, l.orgao, l.uf, i.descricao_item, l.objeto, f.sim, f.score
  from fused f
  join public.licitacoes_itens i on i.id = f.id
  join public.licitacoes l on l.id = i.licitacao_id
  order by f.score desc
  limit match_count;
$$;

-- 6. Similaridade de cada item com cada segmento: maior cosseno com as narrativas das âncoras e contextos ativos,
--    ponderado pelo peso do termo (peso >= 1 não aumenta). Alimenta o Score Semântico (0-55).
create or replace function public.similaridade_itens_segmentos(p_licitacao_ids uuid[])
returns table (item_id uuid, licitacao_id uuid, grupo_vocabulario_id text, similaridade double precision, termo text)
language sql stable security invoker set search_path = public as $$
  select distinct on (i.id, t.grupo_vocabulario_id)
         i.id, i.licitacao_id, t.grupo_vocabulario_id,
         greatest(0, 1 - (i.embedding <=> t.embedding)) * least(1, coalesce(t.peso, 1)) as sim,
         t.termo
  from public.licitacoes_itens i
  join public.mapa_termos t on t.ativo and t.tipo in ('ancora', 'contexto') and t.embedding is not null
  where i.licitacao_id = any(p_licitacao_ids) and i.embedding is not null
  order by i.id, t.grupo_vocabulario_id, sim desc;
$$;

-- 7. Busca híbrida nos trechos dos anexos ("Perguntar para a IA"), restrita a um edital.
create or replace function public.buscar_chunks_hibrido(
  p_licitacao_id uuid,
  query_embedding vector(1024),
  query_text text,
  match_count integer default 20,
  rrf_k integer default 60
)
returns table (chunk_id uuid, documento_nome text, pagina integer, secao text, conteudo text, similaridade_coseno double precision, score_rrf double precision)
language sql stable security invoker set search_path = public as $$
  with semantic as (
    select ranked.id, ranked.sim, row_number() over (order by ranked.dist) as rank
    from (
      select c.id, c.embedding <=> query_embedding as dist, 1 - (c.embedding <=> query_embedding) as sim
      from public.edital_chunks c
      where c.licitacao_id = p_licitacao_id and query_embedding is not null and c.embedding is not null
      order by c.embedding <=> query_embedding
      limit match_count * 2
    ) ranked
  ),
  lexical as (
    select ranked.id, row_number() over (order by ranked.rank_cd desc) as rank
    from (
      select c.id, ts_rank_cd(c.fts_document, q) as rank_cd
      from public.edital_chunks c, websearch_to_tsquery('portuguese'::regconfig, coalesce(query_text, '')) q
      where c.licitacao_id = p_licitacao_id and c.fts_document @@ q
      order by rank_cd desc
      limit match_count * 2
    ) ranked
  ),
  fused as (
    select coalesce(s.id, x.id) as id,
           coalesce(1.0 / (rrf_k + s.rank), 0) + coalesce(1.0 / (rrf_k + x.rank), 0) as score,
           s.sim
    from semantic s
    full outer join lexical x on x.id = s.id
  )
  select c.id, c.documento_nome, c.pagina, c.secao, c.conteudo, f.sim, f.score
  from fused f
  join public.edital_chunks c on c.id = f.id
  order by f.score desc
  limit match_count;
$$;

revoke execute on function public.buscar_itens_hibrido(vector, text, integer, integer, boolean) from anon, authenticated;
revoke execute on function public.similaridade_itens_segmentos(uuid[]) from anon, authenticated;
revoke execute on function public.buscar_chunks_hibrido(uuid, vector, text, integer, integer) from anon, authenticated;

-- Reversão:
-- drop function if exists public.buscar_chunks_hibrido(uuid, vector, text, integer, integer);
-- drop function if exists public.similaridade_itens_segmentos(uuid[]);
-- drop function if exists public.buscar_itens_hibrido(vector, text, integer, integer, boolean);
-- drop table if exists public.licitacoes_avaliacoes;
-- drop table if exists public.licitacoes_itens;
-- alter table public.edital_chunks drop column if exists fts_document;
-- alter table public.mapa_termos drop column if exists fts_document, drop column if exists embedding_modelo, drop column if exists embedding, drop column if exists texto_embedding;
-- (edital_chunks.embedding volta a vector(1536) com: alter table public.edital_chunks alter column embedding type vector(1536) using null;)
