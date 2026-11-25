-- Limpeza das licitações gravadas pelo motor de uma etapa (neuro-simbolico-v1).
-- Medição de 25/11/2026: das 38 gravadas, 1 era do ramo da SisnacMed, 5 duvidosas e 32 irrelevantes.
-- Rodar no SQL Editor do Supabase DEPOIS do merge do juiz final (neuro-simbolico-v2).
-- Mantém o que alguém já triou (em análise, aprovada, descartada). A próxima coleta semanal relê
-- os editais ainda abertos, agora com o juiz.

begin;

create table if not exists public.licitacoes_backup_20261125 as
  select * from public.licitacoes where analise_json->>'versao_motor' = 'neuro-simbolico-v1';

create table if not exists public.licitacao_segmentos_backup_20261125 as
  select s.* from public.licitacao_segmentos s
  join public.licitacoes l on l.id = s.licitacao_id
  where l.analise_json->>'versao_motor' = 'neuro-simbolico-v1';

-- licitacao_segmentos, edital_documentos e edital_chunks saem junto (on delete cascade).
delete from public.licitacoes
where analise_json->>'versao_motor' = 'neuro-simbolico-v1'
  and coalesce(status_triagem, 'nova') = 'nova';

commit;

-- Conferência: deve sobrar só o que já foi triado por alguém.
select status_triagem, count(*) from public.licitacoes group by 1;
