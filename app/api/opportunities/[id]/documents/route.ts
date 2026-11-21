import { NextRequest, NextResponse } from "next/server";
import { processOpportunityDocuments } from "@/lib/server/documents";
import { rejectCrossSiteMutation } from "@/lib/server/http";

type Context = { params: Promise<{ id: string }> };
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: NextRequest, { params }: Context) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: "Configure OPENAI_API_KEY para gerar embeddings." }, { status: 503 });
  try {
    const { id } = await params;
    return NextResponse.json({ ok: true, ...await processOpportunityDocuments(id) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha ao processar os anexos.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
