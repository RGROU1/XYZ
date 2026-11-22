import { getSupabaseAdmin } from "@/lib/server/supabase";
import { hasAnalysisColumn } from "@/lib/server/rescore";
import { recordFor, triageByContext, triageEnabled, triageScore } from "@/lib/server/cascade/context-triage";
import { bandFor } from "@/lib/server/scoring";

type Pending = { id: string; objeto: string | null; analise_json: Record<string, any> | null };

/**
 * Lê a fila de editais com "triagem pendente" (área da saúde, sem termo literal do Mapa) e aplica a leitura
 * por contexto do Claude. Roda depois de cada coleta, com o tempo que sobrar, e pelo botão/rota manual.
 * O que não couber no tempo fica na fila para a próxima rodada.
 */
export async function runPendingTriage(budgetMs: number) {
  if (!triageEnabled()) return { skipped: "Triagem por contexto desligada (sem ANTHROPIC_API_KEY ou RADAR_TRIAGEM_IA=0)." };
  if (!(await hasAnalysisColumn())) return { skipped: "Falta a coluna analise_json (migração do motor v3)." };
  if (budgetMs < 30000) return { skipped: "Sem tempo nesta execução; a fila segue para a próxima." };
  const db = getSupabaseAdmin();
  const { data, error } = await db
    .from("licitacoes")
    .select("id,objeto,analise_json")
    .eq("analise_json->triagem_ia->>status", "pendente")
    .gt("data_encerramento", new Date().toISOString())
    .order("data_encerramento", { ascending: true })
    .limit(1600);
  if (error) throw new Error(`Não foi possível ler a fila da triagem: ${error.message}`);
  const pending = (data ?? []) as Pending[];
  if (!pending.length) return { pending: 0, judged: 0, lifted: 0, failures: 0 };

  const { verdicts, failures } = await triageByContext(pending.map((row) => ({ id: row.id, text: row.objeto ?? "" })), budgetMs);
  let lifted = 0;
  const updates: Array<{ id: string; update: Record<string, unknown>; segment?: { segmento_id: string; aderencia_percentual: number } }> = [];
  for (const row of pending) {
    const verdict = verdicts.get(row.id);
    if (!verdict) continue;
    const record = recordFor(verdict);
    const previous = row.analise_json ?? {};
    const value = triageScore(record);
    const blocked = (previous.segmentos as Array<{ id: string; regras?: string[] }> | undefined)?.some((entry) => entry.id === record.segmento && entry.regras?.includes("exclusao_absoluta"));
    if (value > 0 && record.segmento && !blocked) {
      lifted += 1;
      const excerpt = record.motivo;
      updates.push({
        id: row.id,
        update: {
          aderencia_percentual: value,
          segmento_principal_id: record.segmento,
          termos_encontrados: [],
          evidencias_json: [{ termo: "Leitura por contexto (IA)", fonte: "objeto da contratação no PNCP", trecho: excerpt }],
          analise_json: { ...previous, triagem_ia: record, faixa: bandFor(value, true), revisar: true, segmento: record.segmento, regras: ["triagem_ia_contexto", ...((previous.regras as string[]) ?? [])] },
        },
        segment: { segmento_id: record.segmento, aderencia_percentual: value },
      });
    } else {
      updates.push({ id: row.id, update: { analise_json: { ...previous, triagem_ia: record } } });
    }
  }
  for (let index = 0; index < updates.length; index += 20) {
    const slice = updates.slice(index, index + 20);
    const results = await Promise.all(slice.map((item) => db.from("licitacoes").update(item.update).eq("id", item.id)));
    const failed = results.find((result) => result.error);
    if (failed?.error) throw new Error(`Erro ao gravar a triagem: ${failed.error.message}`);
  }
  const mappings = updates.flatMap((item) => (item.segment ? [{ licitacao_id: item.id, ...item.segment }] : []));
  for (let offset = 0; offset < mappings.length; offset += 300) {
    const { error: mapError } = await db.from("licitacao_segmentos").upsert(mappings.slice(offset, offset + 300), { onConflict: "licitacao_id,segmento_id" });
    if (mapError) throw new Error(`Erro ao gravar o segmento da triagem: ${mapError.message}`);
  }
  return { pending: pending.length, judged: verdicts.size, lifted, failures };
}
