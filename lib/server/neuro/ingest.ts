import type { SupabaseClient } from "@supabase/supabase-js";
import { passesHealthGate } from "@/lib/server/cascade/context-triage";
import { evaluateEdital, type NeuroTerm, type SegmentEvaluation } from "@/lib/server/neuro/score";
import { bestAderencia, buildProfiles, fetchPncpItems, GRAY_ZONE, semanticProvider, semanticScores, textWithItems, type PncpItem, type ProfileTerm, type SemanticVerdict } from "@/lib/server/neuro/semantic";
import type { SegmentScore } from "@/lib/server/scoring";

/**
 * Motor neuro-simbólico na coleta (porta de entrada desde 22/11/2026, pedido do Rafael):
 * 1. Leitura semântica de cada edital contra os perfis completos dos 7 segmentos (semantic.ts).
 * 2. Zona cinzenta (aderência entre 0,30 e 0,63): baixa os itens do edital no PNCP e lê de novo, com os itens.
 * 3. Fórmula de score.ts: semântico (até 80) + âncora literal (até 15) + contexto literal (até 10); exclusão multiplica.
 * 4. Entra na base: decisão diferente de "descartar" e nota >= corte de gravação (50).
 * Edital que a leitura semântica não alcançou no tempo, mas tem âncora literal, segue pelo motor de regras v3.
 */

export const NEURO_VERSION = "neuro-simbolico-v1";
const ITEM_FETCH_MAX = Math.max(0, Number(process.env.RADAR_ITENS_POR_LOTE ?? 40) || 0);

export type NeuroCandidate = { key: string; text: string; cnpj: string; year: number; sequence: number };
export type NeuroResult = { key: string; evaluations: SegmentEvaluation[]; verdict: SemanticVerdict; items: PncpItem[]; best: SegmentEvaluation | null };

/** Quem vale ler: com o Claude, só o que passa no filtro de saúde ou tem âncora (custo); com embeddings, tudo. */
export function neuroPrefilter(text: string, hasAnchor: boolean) {
  return semanticProvider() === "embeddings" || hasAnchor || passesHealthGate(text);
}

export function neuroAnalysis(result: NeuroResult, provider: string | null) {
  const best = result.best;
  return {
    versao_motor: NEURO_VERSION,
    provedor_semantico: provider,
    faixa: best ? (best.decisao === "relevante" ? "alta" : best.decisao === "revisar" ? "revisar" : "descartado") : "descartado",
    revisar: best?.decisao === "revisar",
    segmento: best && best.decisao !== "descartar" ? best.grupo_vocabulario_id : null,
    decisao: best?.decisao ?? "descartar",
    semantica: { aderencia: result.verdict.aderencia, motivo: result.verdict.motivo, itens_lidos: result.items.length },
    ancoras: best?.ancoras_match ?? [],
    contextos: best?.contextos_match ?? [],
    exclusoes: best?.exclusoes_match ?? [],
    segmentos: result.evaluations.map((entry) => ({
      id: entry.grupo_vocabulario_id, nota: entry.score_final, decisao: entry.decisao, regra: entry.regra,
      semantico: entry.score_semantico, ancora: entry.score_ancora, contexto: entry.score_contexto, similaridade: entry.similaridade,
    })),
  };
}

/** Converte a avaliação neuro no formato que a gravação já usa (só segmentos que não foram descartados). */
export function neuroScores(evaluations: SegmentEvaluation[]): SegmentScore[] {
  return evaluations.filter((entry) => entry.decisao !== "descartar").map((entry) => ({
    segmentId: entry.grupo_vocabulario_id,
    score: entry.score_final,
    lexical: 0,
    band: entry.decisao === "relevante" ? "alta" : "revisar",
    review: entry.decisao === "revisar",
    reasons: [`neuro_${entry.decisao}`, entry.regra],
    terms: [...entry.ancoras_match, ...entry.contextos_match],
    matched: [],
    anchors: entry.ancoras_match,
    contexts: entry.contextos_match,
    generic: [],
    excludedBy: entry.exclusoes_match,
    hasAnchor: entry.ancoras_match.length > 0,
  })) as unknown as SegmentScore[];
}

/**
 * Lê, avalia e devolve a avaliação de cada candidato. reuse: veredito semântico já gravado (mesmo edital em
 * rodada anterior) para não pagar a leitura de novo.
 */
export async function neuroClassify(candidates: NeuroCandidate[], terms: Array<NeuroTerm & ProfileTerm>, segments: string[], budgetMs: number, reuse: Map<string, SemanticVerdict> = new Map()) {
  const started = Date.now();
  const provider = semanticProvider();
  const profiles = buildProfiles(terms.filter((term) => segments.includes(term.grupo_vocabulario_id)));
  const verdicts = new Map(reuse);
  const toRead = candidates.filter((entry) => !verdicts.has(entry.key));
  const first = await semanticScores(toRead.map((entry) => ({ id: entry.key, text: entry.text })), profiles, Math.max(30000, budgetMs * 0.7));
  for (const [key, verdict] of first.verdicts) verdicts.set(key, verdict);

  // Zona cinzenta: os itens costumam trazer o nome do equipamento que o objeto não diz.
  const items = new Map<string, PncpItem[]>();
  const gray = candidates
    .filter((entry) => { const value = bestAderencia(verdicts.get(entry.key)); return verdicts.has(entry.key) && value >= GRAY_ZONE.min && value < GRAY_ZONE.max; })
    .sort((a, b) => bestAderencia(verdicts.get(b.key)) - bestAderencia(verdicts.get(a.key)))
    .slice(0, ITEM_FETCH_MAX);
  const itemDeadline = started + budgetMs * 0.82;
  for (let offset = 0; offset < gray.length && Date.now() < itemDeadline; offset += 4) {
    const slice = gray.slice(offset, offset + 4);
    const fetched = await Promise.all(slice.map((entry) => fetchPncpItems(entry.cnpj, entry.year, entry.sequence)));
    slice.forEach((entry, index) => { if (fetched[index].length) items.set(entry.key, fetched[index]); });
  }
  const reread = gray.filter((entry) => items.has(entry.key));
  let second = { failures: 0, pending: 0, lastError: "" };
  const remaining = budgetMs - (Date.now() - started);
  if (reread.length && remaining > 25000) {
    const result = await semanticScores(reread.map((entry) => ({ id: entry.key, text: textWithItems(entry.text, items.get(entry.key)!) })), profiles, remaining);
    // A segunda leitura viu mais informação: ela vale.
    for (const [key, verdict] of result.verdicts) verdicts.set(key, { ...verdict, motivo: `${verdict.motivo} (lidos os itens do edital)`.trim() });
    second = { failures: result.failures, pending: result.pending, lastError: result.lastError };
  }

  const results = new Map<string, NeuroResult>();
  for (const entry of candidates) {
    const verdict = verdicts.get(entry.key);
    if (!verdict) continue;
    const list = items.get(entry.key) ?? [];
    const evaluations = evaluateEdital([{ id: "objeto", texto: textWithItems(entry.text, list), similaridade: verdict.aderencia }], terms, segments);
    results.set(entry.key, { key: entry.key, evaluations, verdict, items: list, best: evaluations[0] ?? null });
  }
  return {
    provider,
    results,
    stats: { distribuicao: distribution(candidates, verdicts), amostra: sample(candidates, verdicts), lidos: first.verdicts.size, reaproveitados: reuse.size, sem_leitura: candidates.length - verdicts.size, zona_cinzenta: gray.length, com_itens: reread.length, falhas: first.failures + second.failures, erro: (second.lastError || first.lastError || "").slice(0, 300) },
  };
}

/** Quantos editais caíram em cada faixa de aderência (para calibrar sem gravar o que ficou de fora). */
function distribution(candidates: NeuroCandidate[], verdicts: Map<string, SemanticVerdict>) {
  const out = { sem_segmento: 0, abaixo_030: 0, de_030_a_063: 0, de_063_acima: 0 };
  for (const entry of candidates) {
    const verdict = verdicts.get(entry.key);
    if (!verdict) continue;
    const value = bestAderencia(verdict);
    if (!Object.keys(verdict.aderencia).length) out.sem_segmento += 1;
    else if (value < GRAY_ZONE.min) out.abaixo_030 += 1;
    else if (value < GRAY_ZONE.max) out.de_030_a_063 += 1;
    else out.de_063_acima += 1;
  }
  return out;
}

/** Os 12 editais de maior aderência do lote, gravados ou não, com o motivo dado pela IA. */
function sample(candidates: NeuroCandidate[], verdicts: Map<string, SemanticVerdict>) {
  return candidates
    .filter((entry) => verdicts.has(entry.key))
    .map((entry) => ({ entry, verdict: verdicts.get(entry.key)! }))
    .sort((a, b) => bestAderencia(b.verdict) - bestAderencia(a.verdict))
    .slice(0, 12)
    .map(({ entry, verdict }) => ({ id: entry.key, aderencia: verdict.aderencia, motivo: verdict.motivo, objeto: entry.text.slice(0, 220) }));
}

/** Grava avaliações por segmento e itens (item 0 = objeto). Tabelas da migração neuro; falha aqui não derruba a coleta. */
export async function persistNeuroDetails(db: SupabaseClient, saved: Array<{ id: string; key: string; objeto: string; result: NeuroResult }>) {
  if (!saved.length) return { ok: true };
  try {
    const ids = saved.map((entry) => entry.id);
    for (let offset = 0; offset < ids.length; offset += 300) {
      const slice = ids.slice(offset, offset + 300);
      await db.from("licitacoes_avaliacoes").delete().in("licitacao_id", slice);
      await db.from("licitacoes_itens").delete().in("licitacao_id", slice);
    }
    const itemRows = saved.flatMap(({ id, key, objeto, result }) => [
      { licitacao_id: id, pncp_id: key, numero_item: 0, descricao_item: objeto.slice(0, 4000), texto_busca: objeto.slice(0, 8000) },
      ...result.items.map((item) => ({ licitacao_id: id, pncp_id: key, ...item, texto_busca: item.descricao_item })),
    ]);
    for (let offset = 0; offset < itemRows.length; offset += 300) {
      const { error } = await db.from("licitacoes_itens").upsert(itemRows.slice(offset, offset + 300), { onConflict: "licitacao_id,numero_item" });
      if (error) throw error;
    }
    const evaluationRows = saved.flatMap(({ id, key, result }) => result.evaluations.map((entry) => ({
      licitacao_id: id,
      segmento_id: entry.grupo_vocabulario_id,
      grupo_vocabulario_id: entry.grupo_vocabulario_id,
      pncp_id: key,
      score_final: Math.max(0, Math.min(100, entry.score_final)),
      decisao: entry.decisao,
      regra: entry.regra,
      score_semantico: entry.score_semantico,
      score_ancora: entry.score_ancora,
      score_contexto: entry.score_contexto,
      score_bruto: entry.score_bruto,
      similaridade: entry.similaridade,
      termo_mais_similar: entry.termo_mais_similar,
      ancoras_match: entry.ancoras_match,
      contextos_match: entry.contextos_match,
      exclusoes_match: entry.exclusoes_match,
      itens_avaliados: Math.max(1, result.items.length),
      itens_relevantes: entry.decisao === "relevante" ? 1 : 0,
      justificativa_ia: result.verdict.motivo || null,
      versao_motor: NEURO_VERSION,
    })));
    for (let offset = 0; offset < evaluationRows.length; offset += 300) {
      const { error } = await db.from("licitacoes_avaliacoes").upsert(evaluationRows.slice(offset, offset + 300), { onConflict: "licitacao_id,segmento_id" });
      if (error) throw error;
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error) };
  }
}

/** Veredito semântico já gravado num edital (para reaproveitar). */
export function storedVerdict(analysis: unknown): SemanticVerdict | null {
  const value = analysis as { versao_motor?: string; semantica?: { aderencia?: Record<string, number>; motivo?: string } } | null;
  if (value?.versao_motor !== NEURO_VERSION || !value.semantica?.aderencia) return null;
  return { aderencia: value.semantica.aderencia, motivo: value.semantica.motivo ?? "" };
}
