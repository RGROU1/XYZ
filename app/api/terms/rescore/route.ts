import { NextRequest, NextResponse } from "next/server";
import { rejectCrossSiteMutation } from "@/lib/server/http";
import { rescoreAll, rescoreIfVocabularyChanged } from "@/lib/server/rescore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Recalcula a aderência de toda a base com o vocabulário ativo (botão do Mapa de termos). Com ?ifChanged=1, só quando o vocabulário mudou. */
export async function POST(request: NextRequest) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  try {
    if (request.nextUrl.searchParams.get("ifChanged")) return NextResponse.json({ ok: true, ...((await rescoreIfVocabularyChanged()) ?? { unchanged: true }) });
    return NextResponse.json({ ok: true, ...(await rescoreAll()) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao recalcular a aderência." }, { status: 502 });
  }
}
