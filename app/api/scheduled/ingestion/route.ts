import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { syncPncp } from "@/lib/server/ingestion";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Configure CRON_SECRET para habilitar a sincronização automática." }, { status: 503 });
  const provided = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return NextResponse.json({ error: "Credencial de agendamento inválida." }, { status: 401 });
  }
  const taskUid = request.headers.get("x-schedule-id");
  if (!taskUid || !/^[A-Za-z0-9_-]{8,128}$/.test(taskUid)) {
    return NextResponse.json({ error: "Identificador da rotina inválido." }, { status: 400 });
  }
  let db;
  try { db = getSupabaseAdmin(); }
  catch { return NextResponse.json({ error: "Supabase indisponível ou não configurado." }, { status: 503 }); }
  const { data: job, error } = await db.from("rotinas_agendadas").select("codigo,task_uid,ativa").eq("codigo", "pncp_ingestion").eq("task_uid", taskUid).eq("ativa", true).maybeSingle();
  if (error) return NextResponse.json({ error: "A associação da rotina não está configurada. Aplique o schema e registre o identificador da rotina no painel." }, { status: 503 });
  if (!job) return NextResponse.json({ error: "Esta rotina não está cadastrada ou foi pausada." }, { status: 403 });
  try {
    const result = await syncPncp("agendada");
    await db.from("rotinas_agendadas").update({ ultima_execucao: new Date().toISOString(), ultimo_status: "sucesso", mensagem: `${result.received} editais recebidos; ${result.newCount} novos.` }).eq("codigo", job.codigo);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha na sincronização agendada.";
    await db.from("rotinas_agendadas").update({ ultima_execucao: new Date().toISOString(), ultimo_status: "erro", mensagem: message.slice(0, 500) }).eq("codigo", job.codigo);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
