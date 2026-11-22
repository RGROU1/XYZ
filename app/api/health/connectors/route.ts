import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin, hasSupabaseConfig } from "@/lib/server/supabase";
import { CLAUDE_MODEL, getClaudeClient, hasClaudeConfig } from "@/lib/server/claude";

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

  if (!hasClaudeConfig()) {
    checks.push({ code: "claude", name: "API do Claude · leitura de anexos", status: "desconectado", detail: "Falta cadastrar ANTHROPIC_API_KEY nas variáveis de ambiente da Vercel.", checkedAt });
  } else {
    try {
      await getClaudeClient().models.retrieve(CLAUDE_MODEL, {}, { timeout: 8000, maxRetries: 0 });
      checks.push({ code: "claude", name: "API do Claude · leitura de anexos", status: "conectado", detail: `A API aceitou a chave e confirmou o modelo ${CLAUDE_MODEL}; a verificação não consome tokens.`, checkedAt });
    } catch {
      checks.push({ code: "claude", name: "API do Claude · leitura de anexos", status: "erro", detail: `A chave está cadastrada, mas a API não confirmou o modelo ${CLAUDE_MODEL}. Confira se a chave é válida e tem crédito.`, checkedAt });
    }
  }
  return NextResponse.json({ checks }, { headers: { "cache-control": "no-store" } });
}
