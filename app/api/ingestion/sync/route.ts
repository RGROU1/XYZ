import { NextRequest, NextResponse } from "next/server";
import { syncPncp } from "@/lib/server/ingestion";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  try {
    const result = await syncPncp("manual");
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha na sincronização.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
