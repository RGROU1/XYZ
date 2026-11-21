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
    const rows: Array<Record<string, any>> = [];
    let expected = 1;
    for (let offset = 0; offset < expected; offset += 500) {
      const result = await db.rpc("filtrar_oportunidades", {
        p_segmentos: segments.length ? segments : null, p_ufs: ufs.length ? ufs : null,
        p_regiao: region || "Brasil", p_aderencia_minima: 30, p_limite: 500, p_offset: offset,
      });
      if (result.error) throw new Error("Falha ao consultar oportunidades com evidência.");
      const batch = result.data ?? [];
      expected = Number(batch[0]?.total_count ?? 0);
      if (!batch.length && offset < expected) throw new Error("A consulta de relevância retornou dados incompletos.");
      rows.push(...batch);
    }
    const summary = summaryResult.data;
    const brazilDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });
    const counts = new Map<string, number>();
    for (const row of rows) {
      const day = brazilDay.format(new Date(row.created_at));
      counts.set(day, (counts.get(day) ?? 0) + 1);
    }
    return NextResponse.json({
      ...summary,
      collectedCount: summary.kpis.opportunities,
      kpis: { ...summary.kpis, opportunities: rows.length,
        highFit: rows.filter(row => row.aderencia_percentual >= 70).length,
        dueSoon: rows.filter(row => Date.parse(row.data_encerramento) <= Date.now() + 3 * 86400000).length },
      opportunities: rows.slice(0, 6),
      trend: summary.trend.map((entry: { date: string }) => ({ ...entry, count: counts.get(String(entry.date).slice(0, 10)) ?? 0 })),
      segmentCounts: summary.segmentCounts.map((entry: { id: string }) => ({ ...entry, count: rows.filter(row => row.segmento_principal_id === entry.id).length })),
      hasData: rows.length > 0, truncated: false,
      connector: connectorResult.data ?? null,
    }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Supabase indisponível ou ainda sem configuração inicial." }, { status: 503 });
  }
}
