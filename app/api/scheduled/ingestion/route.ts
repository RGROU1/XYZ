import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { syncPncp } from "@/lib/server/ingestion";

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
    const result = await syncPncp("agendada");
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha na sincronização agendada.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
