import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * Dados da Visão geral: total coletado, editais com alguma aderência (para o gráfico por
 * segmento e a lista de alta aderência) e o estado do conector PNCP.
 */
export async function GET() {
  try {
    const db = getSupabaseAdmin();
    const [totalResult, connectorResult] = await Promise.all([
      db.from("licitacoes").select("id", { count: "exact", head: true }),
      db.from("conectores_fonte").select("ultima_sincronizacao,total_coletado,status").eq("codigo", "pncp").maybeSingle(),
    ]);
    if (totalResult.error || connectorResult.error) return NextResponse.json({ error: "O schema do Supabase precisa ser verificado." }, { status: 503 });
    const rows: Array<Record<string, unknown>> = [];
    let expected = 1;
    for (let offset = 0; offset < expected && offset < 10000; offset += 1000) {
      const result = await db.rpc("filtrar_oportunidades", { p_aderencia_minima: 1, p_limite: 1000, p_offset: offset });
      if (result.error) throw new Error("Falha ao consultar oportunidades com aderência.");
      const batch = (result.data ?? []) as Array<Record<string, unknown>>;
      expected = Number(batch[0]?.total_count ?? 0);
      if (!batch.length) break;
      rows.push(...batch);
    }
    return NextResponse.json({
      collected: totalResult.count ?? 0,
      rows: rows.map((row) => ({
        id: row.id, numero_edital: row.numero_edital, orgao: row.orgao, uf: row.uf, municipio: row.municipio,
        objeto: row.objeto, segmento_principal_id: row.segmento_principal_id, aderencia_percentual: Number(row.aderencia_percentual ?? 0),
        data_encerramento: row.data_encerramento, status_triagem: row.status_triagem,
      })),
      connector: connectorResult.data ?? null,
    }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Supabase indisponível ou ainda sem configuração inicial." }, { status: 503 });
  }
}
