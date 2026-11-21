import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { REGIONS, SEGMENTS } from "@/lib/shared/constants";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const db = getSupabaseAdmin();
    const params = request.nextUrl.searchParams;
    const validSegmentIds = new Set<string>(SEGMENTS.map((segment) => segment.id));
    const segments = Array.from(new Set((params.get("segments") || "").split(",").filter((id) => validSegmentIds.has(id))));
    const validUfs = new Set(Object.keys(REGIONS));
    const ufs = Array.from(new Set((params.get("ufs") || "").split(",").map((uf) => uf.toUpperCase()).filter((uf) => validUfs.has(uf))));
    const region = params.get("region");
    if (region && region !== "Brasil" && !Object.values(REGIONS).includes(region)) return NextResponse.json({ error: "Região inválida." }, { status: 400 });
    const [summaryResult, connectorResult] = await Promise.all([
      db.rpc("resumo_oportunidades", { p_segmentos: segments.length ? segments : null, p_ufs: ufs.length ? ufs : null, p_regiao: region || "Brasil" }),
      db.from("conectores_fonte").select("ultima_sincronizacao,total_coletado,status").eq("codigo", "pncp").maybeSingle(),
    ]);
    if (summaryResult.error || connectorResult.error || !summaryResult.data) return NextResponse.json({ error: "O schema do Supabase precisa ser verificado." }, { status: 503 });
    return NextResponse.json({ ...summaryResult.data, connector: connectorResult.data ?? null }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Supabase indisponível ou ainda sem configuração inicial." }, { status: 503 });
  }
}
