import { NextRequest, NextResponse } from "next/server";
import { processOpportunityDocuments } from "@/lib/server/documents";
import { rejectCrossSiteMutation } from "@/lib/server/http";

type Context = { params: Promise<{ id: string }> };
export const runtime = "nodejs";
// Região São Paulo: a API de arquivos e itens do PNCP falhou a partir dos EUA (itens vazios em 40 de 40 editais em 22/11/2026).
export const preferredRegion = "gru1";
export const maxDuration = 300;

export async function POST(request: NextRequest, { params }: Context) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  try {
    const { id } = await params;
    return NextResponse.json({ ok: true, ...await processOpportunityDocuments(id) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha ao processar os anexos.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
