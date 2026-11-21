-- Correções apontadas pelo Security Advisor do Supabase (21/11/2026).
-- 1. Funções com search_path fixo, para não depender do caminho de quem chama.
-- 2. rls_auto_enable não pode ser chamada pela API pública (anon/authenticated).
-- O Radar acessa o banco só pelo servidor, com a chave secret; nada muda no app.

alter function public.validar_limite_mapa_termos() set search_path = public, pg_temp;
alter function public.touch_updated_at() set search_path = public, pg_temp;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'match_edital_chunks' loop
    execute format('alter function %s set search_path = public, pg_temp', f);
  end loop;
end $$;

do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'rls_auto_enable') then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
