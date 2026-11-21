-- SisnacMed Radar — inicialização para Supabase SQL Editor
-- Executar uma vez em um projeto Supabase vazio. O backend usa exclusivamente service_role
-- A aplicação oferece acesso direto e executa as operações através do servidor.

create extension if not exists pgcrypto;
create extension if not exists vector;

create table if not exists public.organization_members (
  open_id text primary key,
  email text not null,
  nome text not null,
  papel text not null default 'analista' check (papel in ('admin', 'analista', 'leitura')),
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.conectores_fonte (
  id uuid primary key default gen_random_uuid(),
  codigo text unique not null,
  nome text not null,
  descricao text,
  endpoint_base text,
  status text not null default 'desconectado' check (status in ('conectado', 'desconectado', 'erro', 'pausado')),
  ativo boolean not null default false,
  ultima_sincronizacao timestamptz,
  total_coletado integer not null default 0,
  ultima_mensagem text,
  config_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.segmentos (
  id text primary key,
  nome text not null,
  subtitulo_marca text,
  cor_hex text not null,
  grupo_vocabulario_id text not null
);

create table if not exists public.mapa_termos (
  id uuid primary key default gen_random_uuid(),
  grupo_vocabulario_id text not null,
  termo text not null,
  ativo boolean not null default true,
  peso numeric(3,2) not null default 1.00 check (peso between 0.01 and 9.99),
  origem text not null default 'manual' check (origem in ('manual', 'planilha', 'pdf', 'inicial')),
  created_at timestamptz not null default now(),
  unique (grupo_vocabulario_id, termo)
);
create index if not exists idx_mapa_termos_grupo_ativo on public.mapa_termos(grupo_vocabulario_id, ativo);

create or replace function public.validar_limite_mapa_termos() returns trigger
language plpgsql as $$
declare
  total_termos integer;
begin
  perform pg_advisory_xact_lock(hashtext(new.grupo_vocabulario_id));
  select count(*) into total_termos
  from public.mapa_termos
  where grupo_vocabulario_id = new.grupo_vocabulario_id
    and (tg_op = 'INSERT' or id <> new.id);
  if total_termos >= 150 then
    raise exception 'Limite de 150 termos atingido para este grupo de vocabulário.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_limite_mapa_termos on public.mapa_termos;
create trigger trg_limite_mapa_termos before insert or update of grupo_vocabulario_id, termo
on public.mapa_termos for each row execute function public.validar_limite_mapa_termos();

create table if not exists public.licitacoes (
  id uuid primary key default gen_random_uuid(),
  chave_unica text unique not null,
  conector_id uuid references public.conectores_fonte(id),
  numero_edital text not null,
  orgao text not null,
  uf char(2) not null,
  regiao text not null,
  municipio text not null default '',
  objeto text not null,
  valor_estimado numeric(15,2),
  data_abertura timestamptz,
  data_encerramento timestamptz not null,
  url_edital text,
  storage_path_pdf text,
  segmento_principal_id text references public.segmentos(id),
  aderencia_percentual integer not null default 0 check (aderencia_percentual between 0 and 100),
  sinal_em_anexo boolean not null default false,
  termos_encontrados text[] not null default '{}',
  evidencias_json jsonb not null default '[]'::jsonb,
  fonte_json jsonb not null default '{}'::jsonb,
  status_triagem text not null default 'nova' check (status_triagem in ('nova', 'em_analise', 'aprovada', 'descartada')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_licitacoes_uf on public.licitacoes(uf);
create index if not exists idx_licitacoes_segmento on public.licitacoes(segmento_principal_id);
create index if not exists idx_licitacoes_encerramento on public.licitacoes(data_encerramento);
create index if not exists idx_licitacoes_aderencia on public.licitacoes(aderencia_percentual desc);
create index if not exists idx_licitacoes_created on public.licitacoes(created_at desc);
create index if not exists idx_licitacoes_search on public.licitacoes using gin (to_tsvector('portuguese', coalesce(objeto, '') || ' ' || coalesce(orgao, '') || ' ' || coalesce(numero_edital, '')));

create table if not exists public.licitacao_segmentos (
  licitacao_id uuid not null references public.licitacoes(id) on delete cascade,
  segmento_id text not null references public.segmentos(id),
  aderencia_percentual integer not null default 0 check (aderencia_percentual between 0 and 100),
  primary key (licitacao_id, segmento_id)
);
create index if not exists idx_licitacao_segmentos_segmento on public.licitacao_segmentos(segmento_id, aderencia_percentual desc);

create or replace function public.filtrar_oportunidades(
  p_segmentos text[] default null,
  p_ufs text[] default null,
  p_regiao text default null,
  p_aderencia_minima integer default 0,
  p_status text default null,
  p_texto text default null,
  p_encerramento_de timestamptz default null,
  p_encerramento_ate timestamptz default null,
  p_limite integer default 50,
  p_offset integer default 0
) returns table (
  id uuid, chave_unica text, numero_edital text, orgao text, uf char(2), regiao text,
  municipio text, objeto text, valor_estimado numeric, data_abertura timestamptz,
  data_encerramento timestamptz, url_edital text, segmento_principal_id text,
  aderencia_percentual integer, sinal_em_anexo boolean, termos_encontrados text[],
  evidencias_json jsonb, status_triagem text, created_at timestamptz, total_count bigint
)
language sql stable security invoker set search_path = public as $$
  select l.id, l.chave_unica, l.numero_edital, l.orgao, l.uf, l.regiao, l.municipio,
         l.objeto, l.valor_estimado, l.data_abertura, l.data_encerramento, l.url_edital,
         l.segmento_principal_id, l.aderencia_percentual, l.sinal_em_anexo,
         l.termos_encontrados, l.evidencias_json, l.status_triagem, l.created_at,
         count(*) over () as total_count
  from public.licitacoes l
  where l.data_encerramento >= now()
    and (coalesce(cardinality(p_segmentos), 0) = 0 or exists (
      select 1 from public.licitacao_segmentos ls
      where ls.licitacao_id = l.id and ls.segmento_id = any(p_segmentos)
    ))
    and (coalesce(cardinality(p_ufs), 0) = 0 or l.uf = any(p_ufs))
    and (p_regiao is null or p_regiao = 'Brasil' or l.regiao = p_regiao)
    and l.aderencia_percentual >= greatest(0, least(coalesce(p_aderencia_minima, 0), 100))
    and (p_status is null or l.status_triagem = p_status)
    and (p_texto is null or l.objeto ilike '%' || p_texto || '%' or l.orgao ilike '%' || p_texto || '%' or l.numero_edital ilike '%' || p_texto || '%')
    and (p_encerramento_de is null or l.data_encerramento >= p_encerramento_de)
    and (p_encerramento_ate is null or l.data_encerramento <= p_encerramento_ate)
  order by l.aderencia_percentual desc, l.data_encerramento asc
  limit greatest(1, least(coalesce(p_limite, 50), 2500)) offset greatest(0, coalesce(p_offset, 0));
$$;
revoke all on function public.filtrar_oportunidades(text[], text[], text, integer, text, text, timestamptz, timestamptz, integer, integer) from public;
grant execute on function public.filtrar_oportunidades(text[], text[], text, integer, text, text, timestamptz, timestamptz, integer, integer) to service_role;

create or replace function public.resumo_oportunidades(
  p_segmentos text[] default null,
  p_ufs text[] default null,
  p_regiao text default null
) returns jsonb
language sql stable security invoker set search_path = public as $$
  with base as (
    select l.* from public.licitacoes l
    where l.data_encerramento >= now()
      and (coalesce(cardinality(p_segmentos), 0) = 0 or exists (
        select 1 from public.licitacao_segmentos ls
        where ls.licitacao_id = l.id and ls.segmento_id = any(p_segmentos)
      ))
      and (coalesce(cardinality(p_ufs), 0) = 0 or l.uf = any(p_ufs))
      and (p_regiao is null or p_regiao = 'Brasil' or l.regiao = p_regiao)
  ), stats as (
    select count(*) as total,
      count(*) filter (where aderencia_percentual >= 70) as high_fit,
      count(*) filter (where data_encerramento <= now() + interval '3 days') as due_soon
    from base
  ), daily as (
    select (created_at at time zone 'America/Sao_Paulo')::date as dia, count(*) as total
    from base where created_at >= now() - interval '13 days' group by dia
  ), date_series as (
    select ((now() at time zone 'America/Sao_Paulo')::date - gs.day_offset)::date as dia
    from generate_series(13, 0, -1) as gs(day_offset)
  ), segment_totals as (
    select s.id, s.nome as name, s.subtitulo_marca as brand, s.cor_hex as color,
      count(distinct ls.licitacao_id) as total
    from public.segmentos s
    left join public.licitacao_segmentos ls on ls.segmento_id = s.id
      and exists (select 1 from base b where b.id = ls.licitacao_id)
    group by s.id, s.nome, s.subtitulo_marca, s.cor_hex
  )
  select jsonb_build_object(
    'kpis', jsonb_build_object(
      'opportunities', (select total from stats),
      'highFit', (select high_fit from stats),
      'dueSoon', (select due_soon from stats),
      'activeTerms', (select count(*) from public.mapa_termos where ativo = true)
    ),
    'opportunities', coalesce((select jsonb_agg(to_jsonb(q)) from (
      select id, chave_unica, numero_edital, orgao, uf, regiao, municipio, objeto,
        valor_estimado, data_abertura, data_encerramento, url_edital,
        segmento_principal_id, aderencia_percentual, sinal_em_anexo,
        termos_encontrados, evidencias_json, status_triagem, created_at
      from base order by aderencia_percentual desc, data_encerramento asc limit 6
    ) q), '[]'::jsonb),
    'trend', coalesce((select jsonb_agg(jsonb_build_object('date', d.dia, 'label', to_char(d.dia, 'DD/MM'), 'count', coalesce(t.total, 0)) order by d.dia)
      from date_series d left join daily t on t.dia = d.dia), '[]'::jsonb),
    'segmentCounts', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'brand', brand, 'color', color, 'count', total) order by name) from segment_totals), '[]'::jsonb),
    'hasData', (select total > 0 from stats),
    'truncated', (select total > 2500 from stats),
    'filters', jsonb_build_object('region', coalesce(p_regiao, 'Brasil'), 'ufs', coalesce(to_jsonb(p_ufs), '[]'::jsonb), 'segments', coalesce(to_jsonb(p_segmentos), '[]'::jsonb))
  );
$$;
revoke all on function public.resumo_oportunidades(text[], text[], text) from public;
grant execute on function public.resumo_oportunidades(text[], text[], text) to service_role;

create table if not exists public.edital_documentos (
  id uuid primary key default gen_random_uuid(),
  licitacao_id uuid not null references public.licitacoes(id) on delete cascade,
  documento_nome text not null,
  url_origem text not null,
  storage_path text,
  mime_type text,
  status_processamento text not null default 'pendente' check (status_processamento in ('pendente', 'processando', 'concluido', 'erro', 'ignorado')),
  paginas integer,
  mensagem_erro text,
  sha256 text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (licitacao_id, url_origem)
);
create index if not exists idx_edital_documentos_licitacao on public.edital_documentos(licitacao_id);

create table if not exists public.edital_chunks (
  id uuid primary key default gen_random_uuid(),
  licitacao_id uuid not null references public.licitacoes(id) on delete cascade,
  documento_id uuid references public.edital_documentos(id) on delete cascade,
  documento_nome text not null,
  pagina integer,
  secao text,
  chunk_index integer not null,
  conteudo text not null,
  destaque_relevante boolean not null default false,
  embedding vector(1536),
  created_at timestamptz not null default now(),
  unique (licitacao_id, documento_nome, chunk_index)
);
alter table public.edital_chunks add column if not exists secao text;
alter table public.edital_chunks drop constraint if exists edital_chunks_licitacao_id_documento_nome_chunk_index_key;
do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.edital_chunks'::regclass
      and conname = 'edital_chunks_documento_id_chunk_index_key'
  ) then
    alter table public.edital_chunks add constraint edital_chunks_documento_id_chunk_index_key unique (documento_id, chunk_index);
  end if;
end $$;
create index if not exists idx_chunks_licitacao on public.edital_chunks(licitacao_id);
create index if not exists idx_chunks_embedding_hnsw on public.edital_chunks using hnsw (embedding vector_cosine_ops);

create or replace function public.match_edital_chunks(
  p_query_embedding vector(1536),
  p_licitacao_id uuid,
  p_match_count integer default 8
) returns table (
  chunk_id uuid,
  documento_nome text,
  pagina integer,
  secao text,
  conteudo text,
  similaridade double precision
)
language sql stable as $$
  select c.id, c.documento_nome, c.pagina, c.secao, c.conteudo,
         1 - (c.embedding <=> p_query_embedding) as similaridade
  from public.edital_chunks c
  where c.licitacao_id = p_licitacao_id and c.embedding is not null
  order by c.embedding <=> p_query_embedding
  limit greatest(1, least(coalesce(p_match_count, 8), 12));
$$;
revoke all on function public.match_edital_chunks(vector, uuid, integer) from public;
grant execute on function public.match_edital_chunks(vector, uuid, integer) to service_role;

create table if not exists public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  conector_id uuid references public.conectores_fonte(id),
  origem text not null default 'manual' check (origem in ('manual', 'agendada')),
  status text not null check (status in ('executando', 'concluida', 'erro')),
  itens_recebidos integer not null default 0,
  itens_novos integer not null default 0,
  anexos_processados integer not null default 0,
  mensagem text,
  iniciada_em timestamptz not null default now(),
  concluida_em timestamptz
);
create index if not exists idx_sync_runs_started on public.sync_runs(iniciada_em desc);
create unique index if not exists idx_sync_runs_one_running_per_connector
  on public.sync_runs(conector_id) where status = 'executando';

create table if not exists public.rotinas_agendadas (
  codigo text primary key,
  task_uid text unique not null,
  ativa boolean not null default true,
  ultima_execucao timestamptz,
  ultimo_status text check (ultimo_status in ('sucesso', 'erro')),
  mensagem text,
  cadastrada_por text,
  updated_at timestamptz not null default now()
);

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end; $$;
drop trigger if exists trg_rotinas_agendadas_updated_at on public.rotinas_agendadas;
create trigger trg_rotinas_agendadas_updated_at before update on public.rotinas_agendadas
for each row execute function public.touch_updated_at();
drop trigger if exists trg_licitacoes_updated_at on public.licitacoes;
create trigger trg_licitacoes_updated_at before update on public.licitacoes for each row execute function public.touch_updated_at();
drop trigger if exists trg_edital_documentos_updated_at on public.edital_documentos;
create trigger trg_edital_documentos_updated_at before update on public.edital_documentos for each row execute function public.touch_updated_at();
drop trigger if exists trg_members_updated_at on public.organization_members;
create trigger trg_members_updated_at before update on public.organization_members for each row execute function public.touch_updated_at();

-- Nenhuma tabela é acessível diretamente por anon/authenticated: a aplicação valida OAuth
-- e membership no servidor antes de usar service_role. A service_role do Supabase bypassa RLS.
do $$ declare t text; begin
  foreach t in array array['organization_members','conectores_fonte','segmentos','mapa_termos','licitacoes','licitacao_segmentos','edital_documentos','edital_chunks','sync_runs','rotinas_agendadas'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

insert into public.segmentos (id, nome, subtitulo_marca, cor_hex, grupo_vocabulario_id) values
  ('insumos', 'Insumos', 'Materiais médico-hospitalares', '#2DB7A3', 'insumos_unitarizadora'),
  ('unitarizadora', 'Unitarizadora', 'Farmácia e logística hospitalar · fabricação própria', '#7C8CF8', 'insumos_unitarizadora'),
  ('dispensarios', 'Dispensários', 'Farmácia e logística hospitalar', '#F0A85A', 'dispensarios'),
  ('enfermagem', 'Enfermagem', 'Easy Vein · Easy Crusher', '#E87979', 'enfermagem'),
  ('cozinha', 'Cozinha Hospitalar', 'Nutrição e dietética · Burlodge', '#E0BC55', 'cozinha'),
  ('infusoes', 'Infusões', 'Kapsam', '#59A7DE', 'infusoes'),
  ('rss', 'RSS Ambiental', 'Tratamento de resíduos de saúde · Celitron', '#71B782', 'rss')
on conflict (id) do update set nome = excluded.nome, subtitulo_marca = excluded.subtitulo_marca,
  cor_hex = excluded.cor_hex, grupo_vocabulario_id = excluded.grupo_vocabulario_id;

insert into public.mapa_termos (grupo_vocabulario_id, termo, origem) values
  ('insumos_unitarizadora', 'insumos hospitalares', 'inicial'),
  ('insumos_unitarizadora', 'material médico-hospitalar', 'inicial'),
  ('insumos_unitarizadora', 'unitarização de medicamentos', 'inicial'),
  ('insumos_unitarizadora', 'dose unitária', 'inicial'),
  ('insumos_unitarizadora', 'fracionamento de medicamentos', 'inicial'),
  ('dispensarios', 'dispensário de medicamentos', 'inicial'),
  ('dispensarios', 'farmácia hospitalar', 'inicial'),
  ('dispensarios', 'dispensação automatizada', 'inicial'),
  ('dispensarios', 'armazenamento automatizado de medicamentos', 'inicial'),
  ('enfermagem', 'Easy Vein', 'inicial'),
  ('enfermagem', 'Easy Crusher', 'inicial'),
  ('enfermagem', 'dispositivo para punção venosa', 'inicial'),
  ('enfermagem', 'triturador de comprimidos', 'inicial'),
  ('cozinha', 'Burlodge', 'inicial'),
  ('cozinha', 'cozinha hospitalar', 'inicial'),
  ('cozinha', 'distribuição de refeições hospitalares', 'inicial'),
  ('cozinha', 'carrinho térmico para refeições', 'inicial'),
  ('infusoes', 'Kapsam', 'inicial'),
  ('infusoes', 'bomba de infusão', 'inicial'),
  ('infusoes', 'sistema de infusão', 'inicial'),
  ('infusoes', 'equipo de infusão', 'inicial'),
  ('rss', 'Celitron', 'inicial'),
  ('rss', 'resíduos de serviços de saúde', 'inicial'),
  ('rss', 'tratamento de RSS', 'inicial'),
  ('rss', 'esterilização de resíduos hospitalares', 'inicial')
on conflict (grupo_vocabulario_id, termo) do nothing;

insert into public.conectores_fonte (codigo, nome, descricao, endpoint_base, status, ativo)
values ('pncp', 'PNCP', 'Portal Nacional de Contratações Públicas — API pública de contratações com propostas abertas', 'https://pncp.gov.br/api/consulta', 'desconectado', false)
on conflict (codigo) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('licitacoes', 'licitacoes', false, 52428800, array['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/msword','application/octet-stream'])
on conflict (id) do update set public = false;
