import { NextRequest, NextResponse } from "next/server";
import { fetchPncpFile } from "@/lib/server/documents";
import { loadPncpRef, pncpFilesUrl } from "@/lib/server/pncp-files";

export const runtime = "nodejs";
// Região São Paulo: a API de arquivos e itens do PNCP falhou a partir dos EUA (itens vazios em 40 de 40 editais em 22/11/2026).
export const preferredRegion = "gru1";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 50 * 1024 * 1024;
type Context = { params: Promise<{ id: string; seq: string }> };

/**
 * Entrega o arquivo original publicado no PNCP, sem conversão, para o leitor da página do edital.
 * Só baixa de domínios do PNCP (fetchPncpFile valida cada redirecionamento).
 */
export async function GET(request: NextRequest, { params }: Context) {
  const { id, seq } = await params;
  const sequence = Number(seq);
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 9999) return NextResponse.json({ error: "Arquivo inválido." }, { status: 400 });
  try {
    const ref = await loadPncpRef(id);
    if (!ref) return NextResponse.json({ error: "Licitação sem referência no PNCP." }, { status: 404 });
    const upstream = await fetchPncpFile(new URL(`${pncpFilesUrl(ref)}/${sequence}`));
    if (!upstream.ok || !upstream.body) return NextResponse.json({ error: `O PNCP não entregou o arquivo (HTTP ${upstream.status}).` }, { status: 502 });
    const length = Number(upstream.headers.get("content-length") || 0);
    if (length > MAX_BYTES) return NextResponse.json({ error: "Arquivo acima de 50 MB. Use o download direto no PNCP." }, { status: 413 });
    const download = request.nextUrl.searchParams.get("download") === "1";
    const upstreamName = upstream.headers.get("content-disposition")?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)?.[1];
    const name = (upstreamName ? decodeURIComponent(upstreamName) : `edital-${ref.sequence}-${sequence}`).replace(/[^\w.\- ]+/g, "_").slice(0, 120);
    const headers = new Headers({
      "content-type": upstream.headers.get("content-type") || "application/octet-stream",
      "content-disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    });
    if (length) headers.set("content-length", String(length));
    return new Response(upstream.body, { status: 200, headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao baixar o arquivo do PNCP." }, { status: 502 });
  }
}
