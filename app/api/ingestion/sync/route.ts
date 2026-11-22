import { NextRequest, NextResponse } from "next/server";
import { syncPncp } from "@/lib/server/ingestion";
import { rescoreAll } from "@/lib/server/rescore";
import { runPendingTriage } from "@/lib/server/triage-run";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const runtime = "nodejs";
// Região São Paulo: a API de arquivos e itens do PNCP falhou a partir dos EUA (itens vazios em 40 de 40 editais em 22/11/2026).
export const preferredRegion = "gru1";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  try {
    const started = Date.now();
    const result = await syncPncp("manual");
    // Leitura por contexto (IA) dos editais da saúde sem termo literal, com o tempo que sobrar.
    const triage = await runPendingTriage(270000 - (Date.now() - started)).catch((error) => ({ error: error instanceof Error ? error.message : "falha na triagem" }));
    // Mantém toda a base pontuada com o vocabulário atual, se ainda houver tempo na execução.
    const rescore = Date.now() - started < 200000 ? await rescoreAll().catch(() => null) : null;
    return NextResponse.json({ ok: true, ...result, triage, rescored: rescore?.updated ?? null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha na sincronização.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
