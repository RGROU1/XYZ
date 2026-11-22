-- Limpeza total das licitações (reciclagem da base). NÃO executado: exige OK escrito do Rafael.
-- Mantém intactos: public.mapa_termos (termos, tipos e pesos), public.segmentos, os backups e o histórico sync_runs.
-- Ordem: backup completo → tabelas filhas → licitacoes → ponto de parada da coleta.
-- Arquivos no Storage: edital_documentos está vazia em 22/11/2026, então não há anexo a remover do bucket.

begin;

-- 1. Backup do estado atual (licitacoes_backup_20261122 já existe, com as 972 de 19h UTC; esta é a cópia de agora).
create table public.licitacoes_backup_20261122b as select * from public.licitacoes;
create table public.licitacao_segmentos_backup_20261122b as select * from public.licitacao_segmentos;
alter table public.licitacoes_backup_20261122b enable row level security;
alter table public.licitacao_segmentos_backup_20261122b enable row level security;

-- 2. Filhas primeiro (as que existirem).
delete from public.edital_chunks;
delete from public.edital_documentos;
delete from public.licitacao_segmentos;
do $$
begin
  if to_regclass('public.licitacoes_avaliacoes') is not null then execute 'delete from public.licitacoes_avaliacoes'; end if;
  if to_regclass('public.licitacoes_itens') is not null then execute 'delete from public.licitacoes_itens'; end if;
end $$;

-- 3. Por último, as licitações.
delete from public.licitacoes;

-- 4. Coleta recomeça do zero na próxima execução semanal (sem ponto de parada antigo).
update public.conectores_fonte
set total_coletado = 0,
    config_json = coalesce(config_json, '{}'::jsonb) - 'cursors' - 'scan_complete' - 'sweep_started' - 'sweep_date_final' - 'ultima_rodada' - 'idf'
where codigo = 'pncp';

-- 5. Conferência antes do commit: tudo zerado, mapa_termos igual.
select (select count(*) from public.licitacoes) as licitacoes,
       (select count(*) from public.licitacao_segmentos) as licitacao_segmentos,
       (select count(*) from public.edital_documentos) as edital_documentos,
       (select count(*) from public.edital_chunks) as edital_chunks,
       (select count(*) from public.mapa_termos) as mapa_termos,
       (select count(*) from public.licitacoes_backup_20261122b) as backup;

commit;

-- Reversão:
-- insert into public.licitacoes select * from public.licitacoes_backup_20261122b;
-- insert into public.licitacao_segmentos select * from public.licitacao_segmentos_backup_20261122b;
