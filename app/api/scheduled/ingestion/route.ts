import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { syncPncp } from "@/lib/server/ingestion";
import { rescoreAll } from "@/lib/server/rescore";
import { runPendingTriage } from "@/lib/server/triage-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/**
 * Chamado pelo Vercel Cron (ver vercel.json). A Vercel envia GET com
 * "Authorization: Bearer <CRON_SECRET>" quando a variável CRON_SECRET existe no projeto.
 */
export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "Configure CRON_SECRET para habilitar a coleta automática." }, { status: 503 });
  if (!authorized(request)) return NextResponse.json({ error: "Credencial de agendamento inválida." }, { status: 401 });
  try {
    const started = Date.now();
    const result = await syncPncp("agendada");
    // Leitura por contexto (IA) dos editais da saúde sem termo literal, com o tempo que sobrar.
    const triage = await runPendingTriage(270000 - (Date.now() - started)).catch((error) => ({ error: error instanceof Error ? error.message : "falha na triagem" }));
    // Mantém toda a base pontuada com o vocabulário atual, se ainda houver tempo na execução.
    const rescore = Date.now() - started < 200000 ? await rescoreAll().catch(() => null) : null;
    return NextResponse.json({ ok: true, ...result, triage, rescored: rescore?.updated ?? null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha na sincronização agendada.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
