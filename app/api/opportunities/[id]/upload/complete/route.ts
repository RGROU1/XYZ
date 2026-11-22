import { NextRequest, NextResponse } from "next/server";
import { ingestUploadedDocument } from "@/lib/server/documents";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Context = { params: Promise<{ id: string }> };

/** Depois do envio ao bucket: extrai o texto do arquivo e registra o documento do edital. */
export async function POST(request: NextRequest, { params }: Context) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await ingestUploadedDocument(id, String(body.path || ""), String(body.name || "Edital enviado"));
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao processar o arquivo." }, { status: 502 });
  }
}
