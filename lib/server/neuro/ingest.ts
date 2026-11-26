import type { SupabaseClient } from "@supabase/supabase-js";
import { passesHealthGate } from "@/lib/server/cascade/context-triage";
import { evaluateEdital, type NeuroTerm, type SegmentEvaluation } from "@/lib/server/neuro/score";
import { applyJudge, JUDGE_MODEL, judgeEditais, SIEVE_MIN } from "@/lib/server/neuro/judge";
import { bestAderencia, buildProfiles, fetchPncpItems, GRAY_ZONE, semanticProvider, semanticScores, textWithItems, type PncpItem, type ProfileTerm, type SemanticVerdict } from "@/lib/server/neuro/semantic";
import { SEGMENT_PROFILES } from "@/lib/server/neuro/segment-profiles";
import type { SegmentScore } from "@/lib/server/scoring";

/**
 * Motor neuro-simbólico na coleta (versão 2, 25/11/2026):
 * 1. Peneira (semantic.ts, modelo barato): lê cada candidato contra os perfis completos dos 7 segmentos e
 *    separa o que tem alguma chance (aderência >= RADAR_PENEIRA_MIN, padrão 0,30).
 * 2. Itens: baixa no PNCP os itens dos que passaram na peneira (até RADAR_ITENS_POR_LOTE, padrão 40).
 * 3. Juiz (judge.ts, o modelo mais capaz): decide, pelo produto, se o edital compra algo do catálogo da SisnacMed.
 * 4. Fórmula de score.ts sobre o veredito do juiz: semântico (até 80) + âncora literal (até 15) + contexto (até 10);
 *    exclusão multiplica. Só conta o segmento que o juiz apontou; palavra solta não cria segmento novo.
 * 5. Entra na base: juiz disse "compra" ou "talvez", decisão diferente de "descartar" e nota >= corte (50).
 * Edital sem julgamento (peneira barrou, tempo esgotou ou falha da IA) não entra.
 */

export const NEURO_VERSION = "neuro-simbolico-v2";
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
    semantica: { aderencia: result.verdict.aderencia, motivo: result.verdict.motivo, itens_lidos: result.items.length, juiz: result.verdict.juiz ?? null },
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
 * Lê, julga e devolve a avaliação de cada candidato. reuse: veredito do juiz já gravado (mesmo edital em
 * rodada anterior) para não pagar a leitura de novo.
 */
export async function neuroClassify(candidates: NeuroCandidate[], terms: Array<NeuroTerm & ProfileTerm>, segments: string[], budgetMs: number, reuse: Map<string, SemanticVerdict> = new Map()) {
  const started = Date.now();
  // Só entra na leitura o segmento que tem perfil em segment-profiles.ts (fonte da verdade dos segmentos).
  segments = segments.filter((segment) => segment in SEGMENT_PROFILES);
  const provider = semanticProvider();
  const profiles = buildProfiles(terms.filter((term) => segments.includes(term.grupo_vocabulario_id)));
  const verdicts = new Map([...reuse].filter(([, verdict]) => verdict.juiz));
  const toRead = candidates.filter((entry) => !verdicts.has(entry.key));

  // 1. Peneira larga (modelo barato).
  const sieve = await semanticScores(toRead.map((entry) => ({ id: entry.key, text: entry.text })), profiles, Math.max(25000, budgetMs * 0.3));
  const sieved = toRead
    .filter((entry) => sieve.verdicts.has(entry.key) && bestAderencia(sieve.verdicts.get(entry.key)) >= SIEVE_MIN)
    .sort((a, b) => bestAderencia(sieve.verdicts.get(b.key)) - bestAderencia(sieve.verdicts.get(a.key)));

  // 2. Itens do edital: costumam trazer o nome do equipamento que o objeto não diz.
  const items = new Map<string, PncpItem[]>();
  const withItems = sieved.slice(0, ITEM_FETCH_MAX);
  const itemDeadline = started + budgetMs * 0.45;
  for (let offset = 0; offset < withItems.length && Date.now() < itemDeadline; offset += 4) {
    const slice = withItems.slice(offset, offset + 4);
    const fetched = await Promise.all(slice.map((entry) => fetchPncpItems(entry.cnpj, entry.year, entry.sequence)));
    slice.forEach((entry, index) => { if (fetched[index].length) items.set(entry.key, fetched[index]); });
  }

  // 3. Juiz (modelo mais capaz): decide pelo produto.
  const remaining = budgetMs - (Date.now() - started);
  const judged = sieved.length && remaining > 30000
    ? await judgeEditais(sieved.map((entry) => ({ id: entry.key, text: textWithItems(entry.text, items.get(entry.key) ?? []) })), profiles, remaining)
    : { verdicts: new Map<string, SemanticVerdict>(), failures: 0, lastError: sieved.length ? "sem tempo para o juiz nesta rodada" : "", usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, pending: sieved.length };
  for (const [key, verdict] of judged.verdicts) verdicts.set(key, { ...verdict, motivo: items.has(key) ? `${verdict.motivo} (lidos os itens do edital)`.trim() : verdict.motivo });

  const results = new Map<string, NeuroResult>();
  for (const entry of candidates) {
    const verdict = verdicts.get(entry.key) ?? sieve.verdicts.get(entry.key);
    if (!verdict) continue;
    const list = items.get(entry.key) ?? [];
    const evaluations = applyJudge(evaluateEdital([{ id: "objeto", texto: textWithItems(entry.text, list), similaridade: verdict.aderencia }], terms, segments), verdict);
    results.set(entry.key, { key: entry.key, evaluations, verdict, items: list, best: evaluations[0] ?? null });
  }
  const count = (value: string) => [...judged.verdicts.values()].filter((verdict) => verdict.juiz?.veredito === value).length;
  return {
    provider,
    results,
    stats: {
      distribuicao: distribution(toRead, sieve.verdicts), amostra: sample(candidates, verdicts),
      lidos: sieve.verdicts.size, reaproveitados: candidates.length - toRead.length,
      peneira_passou: sieved.length, com_itens: items.size,
      juiz: { modelo: JUDGE_MODEL, julgados: judged.verdicts.size, compra: count("compra"), talvez: count("talvez"), nao: count("nao"), sem_julgamento: judged.pending, tokens: judged.usage },
      sem_leitura: toRead.length - sieve.verdicts.size, falhas: sieve.failures + judged.failures,
      erro: (judged.lastError || sieve.lastError || "").slice(0, 300),
    },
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
    .map(({ entry, verdict }) => ({ id: entry.key, aderencia: verdict.aderencia, juiz: verdict.juiz?.veredito ?? null, motivo: verdict.motivo, objeto: entry.text.slice(0, 220) }));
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
  const value = analysis as { versao_motor?: string; semantica?: { aderencia?: Record<string, number>; motivo?: string; juiz?: SemanticVerdict["juiz"] | null } } | null;
  // Só reaproveita veredito do juiz da versão atual: leituras antigas (sem juiz) são refeitas.
  if (value?.versao_motor !== NEURO_VERSION || !value.semantica?.aderencia || !value.semantica.juiz) return null;
  return { aderencia: value.semantica.aderencia, motivo: value.semantica.motivo ?? "", juiz: value.semantica.juiz };
}
