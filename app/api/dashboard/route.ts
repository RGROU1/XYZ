import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { rescoreIfVocabularyChanged } from "@/lib/server/rescore";

export const maxDuration = 120;

export const dynamic = "force-dynamic";

const dayBR = (value: string | null) => {
  if (!value) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(time);
};

/**
 * Dados compartilhados pelo painel: total coletado, editais com aderência (Visão geral, barra lateral
 * e Triagem), contagem por estado e por dia de encerramento (filtros de Oportunidades) e o conector PNCP.
 */
export async function GET() {
  try {
    // Termos alterados no site ou direto no Supabase entram na aderência antes de montar o painel.
    await rescoreIfVocabularyChanged().catch(() => null);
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

    const extra = new Map<string, { motivo: string | null; quando: string | null; modalidade: string | null }>();
    for (let index = 0; index < rows.length; index += 200) {
      const ids = rows.slice(index, index + 200).map((row) => row.id as string);
      const { data } = await db.from("licitacoes").select("id,motivo_descarte,triagem_atualizada_em,modalidade:fonte_json->>modalidadeNome").in("id", ids);
      (data ?? []).forEach((row: { id: string; motivo_descarte: string | null; triagem_atualizada_em: string | null; modalidade: string | null }) => extra.set(row.id, { motivo: row.motivo_descarte, quando: row.triagem_atualizada_em, modalidade: row.modalidade }));
    }

    const ufCounts: Record<string, number> = {};
    const daily: Record<string, number> = {};
    for (let offset = 0; offset < 20000; offset += 1000) {
      const { data, error } = await db.from("licitacoes").select("uf,data_encerramento").order("id").range(offset, offset + 999);
      if (error) break;
      (data ?? []).forEach((row: { uf: string | null; data_encerramento: string | null }) => {
        if (row.uf) ufCounts[row.uf] = (ufCounts[row.uf] ?? 0) + 1;
        const day = dayBR(row.data_encerramento);
        if (day) daily[day] = (daily[day] ?? 0) + 1;
      });
      if (!data || data.length < 1000) break;
    }

    return NextResponse.json({
      collected: totalResult.count ?? 0,
      rows: rows.map((row) => {
        const more = extra.get(row.id as string);
        return {
          id: row.id, numero_edital: row.numero_edital, orgao: row.orgao, uf: row.uf, municipio: row.municipio,
          objeto: row.objeto, segmento_principal_id: row.segmento_principal_id, aderencia_percentual: Number(row.aderencia_percentual ?? 0),
          data_encerramento: row.data_encerramento, status_triagem: row.status_triagem, valor_estimado: row.valor_estimado,
          termos_encontrados: row.termos_encontrados ?? [], motivo_descarte: more?.motivo ?? null, triagem_atualizada_em: more?.quando ?? null, modalidade: more?.modalidade ?? null,
        };
      }),
      ufCounts,
      daily,
      connector: connectorResult.data ?? null,
    }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Supabase indisponível ou ainda sem configuração inicial." }, { status: 503 });
  }
}
