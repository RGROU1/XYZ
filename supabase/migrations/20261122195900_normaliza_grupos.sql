-- Normaliza os grupos de vocabulário para os 7 segmentos canônicos (ids cozinha, dispensarios, enfermagem,
-- infusoes, unitarizadora, insumos, rss) e remove segmentos duplicados. Mantém termos, tipos e pesos.
-- Em banco novo não encontra nada para alterar.

begin;

-- 0. Backup do que muda.
create table if not exists public.mapa_termos_backup_20261122c as select * from public.mapa_termos;
create table if not exists public.segmentos_backup_20261122 as select * from public.segmentos;
create table if not exists public.licitacao_segmentos_backup_20261122 as select * from public.licitacao_segmentos;
alter table public.mapa_termos_backup_20261122c enable row level security;
alter table public.segmentos_backup_20261122 enable row level security;
alter table public.licitacao_segmentos_backup_20261122 enable row level security;

-- 1. Termos: rótulo do grupo → id canônico do segmento.
update public.mapa_termos set grupo_vocabulario_id = 'cozinha'  where grupo_vocabulario_id in ('nutrição e dietética', 'Nutrição e Dietética');
update public.mapa_termos set grupo_vocabulario_id = 'infusoes' where grupo_vocabulario_id in ('infusões parenteral e quimioterapia', 'Infusões Parenteral e Quimioterapia');
update public.mapa_termos set grupo_vocabulario_id = 'rss'      where grupo_vocabulario_id in ('Resíduos de Serviços de Saúde', 'resíduos Hospitalares');

-- 2. Segmentos canônicos apontam para o próprio id.
update public.segmentos set grupo_vocabulario_id = id where id in ('cozinha', 'dispensarios', 'enfermagem', 'infusoes', 'unitarizadora', 'insumos', 'rss');
update public.segmentos set nome = 'Nutrição e Dietética' where id = 'cozinha' and nome = 'Mutrição e dietética'; -- erro de digitação

-- 3. Notas já gravadas nos segmentos duplicados passam para o canônico; depois os duplicados saem.
insert into public.licitacao_segmentos (licitacao_id, segmento_id, aderencia_percentual)
select licitacao_id,
       case segmento_id when 'nutrição e dietética' then 'cozinha' when 'infusões parenteral e quimioterapia' then 'infusoes' else 'rss' end,
       aderencia_percentual
from public.licitacao_segmentos
where segmento_id in ('nutrição e dietética', 'infusões parenteral e quimioterapia', 'Resíduos de Serviços de Saúde')
on conflict (licitacao_id, segmento_id) do update set aderencia_percentual = greatest(public.licitacao_segmentos.aderencia_percentual, excluded.aderencia_percentual);
delete from public.licitacao_segmentos where segmento_id in ('nutrição e dietética', 'infusões parenteral e quimioterapia', 'Resíduos de Serviços de Saúde');

update public.licitacoes set segmento_principal_id = case segmento_principal_id when 'nutrição e dietética' then 'cozinha' when 'infusões parenteral e quimioterapia' then 'infusoes' else 'rss' end
where segmento_principal_id in ('nutrição e dietética', 'infusões parenteral e quimioterapia', 'Resíduos de Serviços de Saúde');

delete from public.segmentos where id in ('nutrição e dietética', 'infusões parenteral e quimioterapia', 'Resíduos de Serviços de Saúde');

commit;

-- Reversão: restaurar das tabelas *_backup_20261122 / mapa_termos_backup_20261122c.
