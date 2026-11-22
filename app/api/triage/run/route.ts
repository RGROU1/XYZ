import { NextRequest, NextResponse } from "next/server";
import { rejectCrossSiteMutation } from "@/lib/server/http";
import { runPendingTriage } from "@/lib/server/triage-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Roda a leitura por contexto (IA) sobre a fila de editais pendentes, sem coletar de novo. */
export async function POST(request: NextRequest) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  try {
    return NextResponse.json({ ok: true, ...(await runPendingTriage(270000)) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha na triagem por contexto." }, { status: 502 });
  }
}
