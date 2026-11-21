import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const db = getSupabaseAdmin();
    const [connector, runs, schedule] = await Promise.all([
      db.from("conectores_fonte").select("id,codigo,nome,descricao,endpoint_base,status,ativo,ultima_sincronizacao,total_coletado,ultima_mensagem").eq("codigo", "pncp").maybeSingle(),
      db.from("sync_runs").select("id,origem,status,itens_recebidos,itens_novos,anexos_processados,mensagem,iniciada_em,concluida_em").order("iniciada_em", { ascending: false }).limit(15),
      db.from("rotinas_agendadas").select("codigo,ativa,ultima_execucao,ultimo_status,mensagem,updated_at").eq("codigo", "pncp_ingestion").maybeSingle(),
    ]);
    const error = connector.error || runs.error || schedule.error;
    if (error) return NextResponse.json({ error: "As tabelas de conectores e sincronização não estão disponíveis. Aplique o schema Supabase atualizado." }, { status: 503 });
    return NextResponse.json({ connector: connector.data, runs: runs.data ?? [], schedule: schedule.data ?? null }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Supabase indisponível ou não configurado." }, { status: 503 });
  }
}
