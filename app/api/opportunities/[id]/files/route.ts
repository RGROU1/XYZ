import { NextRequest, NextResponse } from "next/server";
import { listPncpFiles, loadPncpRef } from "@/lib/server/pncp-files";

export const runtime = "nodejs";
// Região São Paulo: a API de arquivos e itens do PNCP falhou a partir dos EUA (itens vazios em 40 de 40 editais em 22/11/2026).
export const preferredRegion = "gru1";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const ref = await loadPncpRef(id);
    if (!ref) return NextResponse.json({ error: "Os dados do processo no PNCP não permitem consultar os arquivos." }, { status: 404 });
    const files = await listPncpFiles(ref);
    return NextResponse.json({ files }, { headers: { "cache-control": "private, max-age=300" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao consultar o PNCP." }, { status: 502 });
  }
}
