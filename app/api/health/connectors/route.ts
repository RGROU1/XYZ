import { NextRequest, NextResponse } from "next/server";
import { getOpenAIClient, getSupabaseAdmin, hasOpenAIConfig, hasSupabaseConfig } from "@/lib/server/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {

  const checks: Array<{ code: string; name: string; status: "conectado" | "desconectado" | "erro"; detail: string; checkedAt: string }> = [];
  const checkedAt = new Date().toISOString();

  if (!hasSupabaseConfig()) {
    checks.push({ code: "supabase", name: "Supabase", status: "desconectado", detail: "Configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.", checkedAt });
  } else {
    try {
      const { error } = await getSupabaseAdmin().from("segmentos").select("id", { head: true, count: "exact" });
      checks.push({ code: "supabase", name: "Supabase", status: error ? "erro" : "conectado", detail: error ? "Credenciais recebidas, mas o schema/migração precisa ser verificado." : "Banco acessível e tabela de segmentos disponível.", checkedAt });
    } catch {
      checks.push({ code: "supabase", name: "Supabase", status: "erro", detail: "Não foi possível estabelecer uma conexão com o banco.", checkedAt });
    }
  }

  try {
    const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const url = new URL("https://pncp.gov.br/api/consulta/v1/contratacoes/proposta");
    url.searchParams.set("dataFinal", today);
    url.searchParams.set("pagina", "1");
    url.searchParams.set("tamanhoPagina", "10");
    const response = await fetch(url, { signal: AbortSignal.timeout(12000), cache: "no-store", headers: { accept: "application/json" } });
    const healthy = response.ok || response.status === 204;
    checks.push({ code: "pncp", name: "PNCP", status: healthy ? "conectado" : "erro", detail: healthy ? "API pública de propostas abertas respondeu à verificação." : `A API respondeu HTTP ${response.status}.`, checkedAt });
  } catch {
    checks.push({ code: "pncp", name: "PNCP", status: "erro", detail: "A API pública não respondeu durante a verificação.", checkedAt });
  }

  if (!hasOpenAIConfig()) {
    checks.push({ code: "openai", name: "OpenAI · embeddings e Q&A", status: "desconectado", detail: "Configure OPENAI_API_KEY para embeddings e perguntas documentais.", checkedAt });
  } else {
    try {
      await getOpenAIClient().models.retrieve("text-embedding-3-small", { timeout: 8000, maxRetries: 0 });
      checks.push({ code: "openai", name: "OpenAI · embeddings e Q&A", status: "conectado", detail: "A API aceitou a chave e confirmou o modelo text-embedding-3-small; a verificação não gera embeddings.", checkedAt });
    } catch {
      checks.push({ code: "openai", name: "OpenAI · embeddings e Q&A", status: "erro", detail: "A chave está configurada, mas a API não confirmou o modelo de embeddings.", checkedAt });
    }
  }
  return NextResponse.json({ checks }, { headers: { "cache-control": "no-store" } });
}
