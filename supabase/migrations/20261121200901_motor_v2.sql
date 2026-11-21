-- Motor v2 (21/11/2026)
-- 1. Insumos e Unitarizadora passam a ter vocabulário próprio.
-- 2. Termos ganham tipo: ancora (prova o produto), contexto (só soma com âncora) e exclusao (zera o segmento).
-- 3. Triagem guarda motivo do descarte e data da última decisão.
-- 4. Cópia de segurança do vocabulário anterior antes da carga da revisão.

create table if not exists public.mapa_termos_backup_20261121 as
  select * from public.mapa_termos;
alter table public.mapa_termos_backup_20261121 enable row level security;

alter table public.mapa_termos add column if not exists tipo text not null default 'ancora';
alter table public.mapa_termos drop constraint if exists mapa_termos_tipo_check;
alter table public.mapa_termos add constraint mapa_termos_tipo_check check (tipo in ('ancora', 'contexto', 'exclusao'));
alter table public.mapa_termos drop constraint if exists mapa_termos_origem_check;
alter table public.mapa_termos add constraint mapa_termos_origem_check check (origem in ('manual', 'planilha', 'pdf', 'inicial', 'revisao'));
alter table public.mapa_termos add column if not exists observacao text;

update public.segmentos set grupo_vocabulario_id = id where id in ('insumos', 'unitarizadora');
update public.segmentos set nome = 'Dispensários Eletrônicos' where id = 'dispensarios';
update public.segmentos s set cor_hex = v.cor from (values
  ('insumos', '#2F5D9E'), ('unitarizadora', '#A17FE0'), ('dispensarios', '#D9762B'), ('enfermagem', '#C2456A'),
  ('cozinha', '#A0850F'), ('infusoes', '#2E9BD6'), ('rss', '#0E8F6A')) as v(id, cor) where s.id = v.id;

alter table public.licitacoes add column if not exists motivo_descarte text;
alter table public.licitacoes add column if not exists triagem_atualizada_em timestamptz;
alter table public.licitacoes add column if not exists modalidade text;
create index if not exists idx_licitacoes_status on public.licitacoes(status_triagem);
