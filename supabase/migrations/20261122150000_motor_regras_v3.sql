-- Motor de regras v3 (Fase 1). NÃO aplicado em produção: exige autorização escrita do Rafael.
-- Tudo é aditivo e reversível; o código funciona antes e depois desta migração.

-- 1. Novo tipo de termo: generico (sozinho vale 10% e vai para Revisar; não soma pontos).
alter table public.mapa_termos drop constraint if exists mapa_termos_tipo_check;
alter table public.mapa_termos add constraint mapa_termos_tipo_check check (tipo in ('ancora', 'contexto', 'exclusao', 'generico'));

-- 2. Força da exclusão: absoluta zera sempre; semantica zera sem âncora e, com âncora, limita a 40% e manda para Revisar.
alter table public.mapa_termos add column if not exists forca_exclusao text not null default 'semantica';
alter table public.mapa_termos drop constraint if exists mapa_termos_forca_exclusao_check;
alter table public.mapa_termos add constraint mapa_termos_forca_exclusao_check check (forca_exclusao in ('absoluta', 'semantica'));

-- 3. Explicação da nota gravada com o edital (faixa, regras aplicadas, âncoras, contextos, genéricos, exclusões).
alter table public.licitacoes add column if not exists analise_json jsonb;

-- 4. Resultado comercial, base do aprendizado (few-shot e classificador próprio nas fases seguintes).
alter table public.licitacoes add column if not exists participou boolean;
alter table public.licitacoes add column if not exists resultado text;
alter table public.licitacoes drop constraint if exists licitacoes_resultado_check;
alter table public.licitacoes add constraint licitacoes_resultado_check check (resultado is null or resultado in ('ganhou', 'perdeu', 'desistiu', 'nao_participou', 'irrelevante'));
alter table public.licitacoes add column if not exists motivo_descarte text;

-- Reversão:
-- alter table public.licitacoes drop column if exists motivo_descarte, drop column if exists resultado, drop column if exists participou, drop column if exists analise_json;
-- alter table public.mapa_termos drop column if exists forca_exclusao;
-- update public.mapa_termos set tipo = 'contexto' where tipo = 'generico';
-- alter table public.mapa_termos drop constraint mapa_termos_tipo_check, add constraint mapa_termos_tipo_check check (tipo in ('ancora', 'contexto', 'exclusao'));
