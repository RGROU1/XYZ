import { NextRequest, NextResponse } from "next/server";
import { syncPncp } from "@/lib/server/ingestion";
import { rescoreAll } from "@/lib/server/rescore";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  try {
    const started = Date.now();
    const result = await syncPncp("manual");
    // Mantém toda a base pontuada com o vocabulário atual, se ainda houver tempo na execução.
    const rescore = Date.now() - started < 200000 ? await rescoreAll().catch(() => null) : null;
    return NextResponse.json({ ok: true, ...result, rescored: rescore?.updated ?? null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha na sincronização.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
