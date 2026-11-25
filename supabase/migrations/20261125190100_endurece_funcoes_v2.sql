-- Correções apontadas pelo Security Advisor do Supabase.
-- 1) Funções com search_path fixo (evita que um schema criado depois mude o comportamento delas).
alter function public.validar_limite_mapa_termos() set search_path = public, pg_temp;
alter function public.touch_updated_at() set search_path = public, pg_temp;
alter function public.match_edital_chunks(vector, uuid, integer) set search_path = public, pg_temp;
-- 2) rls_auto_enable é uma função interna (SECURITY DEFINER): não pode ser chamada pela API pública.
revoke execute on function public.rls_auto_enable() from anon, authenticated, public;
