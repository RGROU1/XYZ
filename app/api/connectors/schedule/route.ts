import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  const body = await request.json().catch(() => ({}));
  const taskUid = typeof body.taskUid === "string" ? body.taskUid.trim() : "";
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(taskUid)) return NextResponse.json({ error: "Identificador da rotina inválido." }, { status: 400 });
  try {
    const { data, error } = await getSupabaseAdmin().from("rotinas_agendadas").upsert({ codigo: "pncp_ingestion", task_uid: taskUid, ativa: true, cadastrada_por: null, updated_at: new Date().toISOString() }, { onConflict: "codigo" }).select("codigo,ativa,ultima_execucao,ultimo_status,mensagem,updated_at").single();
    if (error) return NextResponse.json({ error: error.code === "23505" ? "Esse identificador já está associado a outra rotina." : "Não foi possível registrar a rotina. Aplique a versão atual do schema." }, { status: error.code === "23505" ? 409 : 503 });
    return NextResponse.json({ ok: true, schedule: data });
  } catch { return NextResponse.json({ error: "Supabase indisponível." }, { status: 503 }); }
}

export async function DELETE(request: NextRequest) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  try {
    const { error } = await getSupabaseAdmin().from("rotinas_agendadas").update({ ativa: false, updated_at: new Date().toISOString() }).eq("codigo", "pncp_ingestion");
    if (error) return NextResponse.json({ error: "Não foi possível pausar a rotina." }, { status: 503 });
    return NextResponse.json({ ok: true });
  } catch { return NextResponse.json({ error: "Supabase indisponível." }, { status: 503 }); }
}
