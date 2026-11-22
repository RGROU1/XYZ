import { containsTerm, termType } from "@/lib/server/scoring";

/**
 * Pontuação neuro-simbólica do Radar (metodologia "Radar de Licitações: Metodologia Neuro-Simbólica", seção 5),
 * calibrada pelos pesos de public.mapa_termos.
 *
 *   Semântico (0-55) = clamp(similaridade, 0, 1) × 55
 *   Âncora    (0-25) = min(25, Σ peso das âncoras encontradas × 15)
 *   Contexto  (0-20) = min(20, Σ peso dos contextos encontrados × 7)
 *   Bruto = Semântico + Âncora + Contexto
 *
 *   Sem exclusão:              final = min(100, Bruto); "relevante" se final ≥ 65 e (âncora ou similaridade ≥ 0,72);
 *                              "revisar" se final ≥ 45; senão "descartar".
 *   Exclusão COM âncora:       final = Bruto × 0,65 → "revisar" (validação contextual / LLM).
 *   Exclusão SEM âncora:       final = Bruto × 0,20 → "descartar".
 *
 * Diferenças do PDF, por decisão de calibragem:
 * - "qtd_ancoras × 15" vira "Σ peso × 15": com peso 1 é idêntico; peso 0,5 conta meia âncora.
 * - A avaliação é por ITEM: cada item do edital (ou o objeto, quando os itens ainda não foram baixados) recebe
 *   a nota, e o edital fica com o melhor item do segmento (melhor_item_id). Edital multi-item não é diluído.
 * - Nada é zerado: a exclusão multiplica a nota, como no PDF.
 * Módulo puro: sem banco e sem API. A similaridade vem pronta (pgvector) ou é calculada aqui com cosseno.
 */

/** Pesos originais do PDF (seção 5). */
export const NEURO_PDF = {
  semanticMax: 55,
  anchorUnit: 15,
  anchorMax: 25,
  contextUnit: 7,
  contextMax: 20,
  relevantMin: 65,
  relevantSimilarity: 0.72,
  reviewMin: 45,
  exclusionWithAnchor: 0.65,
  exclusionWithoutAnchor: 0.2,
} as const;

/**
 * Pesos "semântico primeiro" (padrão desde 22/11/2026, pedido do Rafael: o contexto decide a entrada, a palavra
 * exata só reforça). Mesma estrutura do PDF, com o semântico valendo até 80. Com o corte de gravação em 50, um
 * edital entra só pelo contexto quando a aderência semântica é de 0,63 ou mais. RADAR_PESOS=pdf volta aos pesos do PDF.
 */
export const NEURO_SEMANTICO = {
  semanticMax: 80,
  anchorUnit: 12,
  anchorMax: 15,
  contextUnit: 5,
  contextMax: 10,
  relevantMin: 65,
  relevantSimilarity: 0.72,
  reviewMin: 45,
  exclusionWithAnchor: 0.65,
  exclusionWithoutAnchor: 0.2,
} as const;

export type NeuroWeights = { [K in keyof typeof NEURO_PDF]: number };
export function neuroWeights(): NeuroWeights {
  return (process.env.RADAR_PESOS || "").toLowerCase() === "pdf" ? NEURO_PDF : NEURO_SEMANTICO;
}
/** Compatibilidade: pesos em vigor no carregamento do módulo. */
export const NEURO: NeuroWeights = neuroWeights();

export type Decision = "relevante" | "revisar" | "descartar";
export type NeuroTerm = { id?: string; termo: string; tipo: string | null; peso: number | null; grupo_vocabulario_id: string; embedding?: number[] | null };
export type NeuroItem = { id: string; texto: string; embedding?: number[] | null; similaridade?: Record<string, number> | null };

export type ItemEvaluation = {
  item_id: string;
  similaridade: number;
  termo_mais_similar: string | null;
  score_semantico: number;
  score_ancora: number;
  score_contexto: number;
  score_bruto: number;
  score_final: number;
  decisao: Decision;
  ancoras_match: string[];
  contextos_match: string[];
  exclusoes_match: string[];
  regra: "sem_exclusao" | "exclusao_com_ancora" | "exclusao_sem_ancora";
};

export type SegmentEvaluation = ItemEvaluation & { grupo_vocabulario_id: string; melhor_item_id: string; itens_avaliados: number; itens_relevantes: number };

export function cosine(a: number[], b: number[]) {
  if (!a?.length || a.length !== b?.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const weight = (term: NeuroTerm) => (Number.isFinite(Number(term.peso)) ? Math.max(0, Number(term.peso)) : 1);

/**
 * Similaridade do item com o segmento: maior cosseno entre o item e as narrativas das âncoras e contextos
 * do segmento (texto_embedding de cada termo), ponderado pelo peso do termo (peso ≥ 1 não aumenta).
 * Se a similaridade já veio do banco (RPC), ela é usada direto.
 */
export function itemSimilarity(item: NeuroItem, positives: NeuroTerm[], group: string) {
  const given = item.similaridade?.[group];
  if (typeof given === "number") return { value: clamp01(given), term: null as string | null };
  if (!item.embedding?.length) return { value: 0, term: null as string | null };
  let best = 0;
  let bestTerm: string | null = null;
  for (const term of positives) {
    if (!term.embedding?.length) continue;
    const value = cosine(item.embedding, term.embedding) * Math.min(1, weight(term));
    if (value > best) { best = value; bestTerm = term.termo; }
  }
  return { value: clamp01(best), term: bestTerm };
}

export function decide(scoreFinal: number, hasAnchor: boolean, similarity: number, hasExclusion: boolean, w: NeuroWeights = neuroWeights()): Decision {
  const NEURO = w;
  if (hasExclusion) return hasAnchor ? "revisar" : "descartar";
  if (scoreFinal >= NEURO.relevantMin && (hasAnchor || similarity >= NEURO.relevantSimilarity)) return "relevante";
  if (scoreFinal >= NEURO.reviewMin) return "revisar";
  return "descartar";
}

export function evaluateItem(item: NeuroItem, groupTerms: NeuroTerm[], group: string): ItemEvaluation {
  const NEURO = neuroWeights();
  const anchors = groupTerms.filter((term) => termType(term) === "ancora");
  const contexts = groupTerms.filter((term) => termType(term) === "contexto");
  const exclusions = groupTerms.filter((term) => termType(term) === "exclusao");
  const found = (terms: NeuroTerm[]) => terms.filter((term) => containsTerm(item.texto, term.termo));
  const anchorHits = found(anchors);
  const contextHits = found(contexts);
  // Exclusão contida numa âncora encontrada não vale (ex.: "BOMBA DE INFUSÃO" dentro de "PREENCHIMENTO BOMBA DE INFUSÃO").
  const exclusionHits = found(exclusions).filter((term) => !anchorHits.some((anchor) => containsTerm(anchor.termo, term.termo)));
  const sim = itemSimilarity(item, [...anchors, ...contexts], group);

  const semantic = sim.value * NEURO.semanticMax;
  const anchor = Math.min(NEURO.anchorMax, anchorHits.reduce((sum, term) => sum + weight(term), 0) * NEURO.anchorUnit);
  const context = Math.min(NEURO.contextMax, contextHits.reduce((sum, term) => sum + weight(term), 0) * NEURO.contextUnit);
  const raw = semantic + anchor + context;
  const hasAnchor = anchorHits.length > 0;
  const hasExclusion = exclusionHits.length > 0;
  const final = hasExclusion ? raw * (hasAnchor ? NEURO.exclusionWithAnchor : NEURO.exclusionWithoutAnchor) : Math.min(100, raw);
  const scoreFinal = Math.round(final);
  return {
    item_id: item.id,
    similaridade: Math.round(sim.value * 1000) / 1000,
    termo_mais_similar: sim.term,
    score_semantico: round1(semantic),
    score_ancora: round1(anchor),
    score_contexto: round1(context),
    score_bruto: round1(raw),
    score_final: scoreFinal,
    decisao: decide(scoreFinal, hasAnchor, sim.value, hasExclusion, NEURO),
    ancoras_match: anchorHits.map((term) => term.termo),
    contextos_match: contextHits.map((term) => term.termo),
    exclusoes_match: exclusionHits.map((term) => term.termo),
    regra: hasExclusion ? (hasAnchor ? "exclusao_com_ancora" : "exclusao_sem_ancora") : "sem_exclusao",
  };
}

const RANK: Record<Decision, number> = { relevante: 2, revisar: 1, descartar: 0 };

/** Edital × segmento: avalia todos os itens e fica com o melhor (decisão primeiro, nota depois). */
export function evaluateSegment(items: NeuroItem[], terms: NeuroTerm[], group: string): SegmentEvaluation | null {
  const groupTerms = terms.filter((term) => term.grupo_vocabulario_id === group);
  if (!items.length) return null;
  if (!groupTerms.length && !items.some((item) => typeof item.similaridade?.[group] === "number" || item.embedding?.length)) return null;
  const evaluations = items.map((item) => evaluateItem(item, groupTerms, group));
  const best = evaluations.reduce((a, b) => (RANK[b.decisao] > RANK[a.decisao] || (RANK[b.decisao] === RANK[a.decisao] && b.score_final > a.score_final) ? b : a));
  return { ...best, grupo_vocabulario_id: group, melhor_item_id: best.item_id, itens_avaliados: evaluations.length, itens_relevantes: evaluations.filter((entry) => entry.decisao === "relevante").length };
}

/** Todos os segmentos de um edital, do melhor para o pior. */
export function evaluateEdital(items: NeuroItem[], terms: NeuroTerm[], groups: string[]) {
  return groups
    .map((group) => evaluateSegment(items, terms, group))
    .filter((entry): entry is SegmentEvaluation => entry !== null)
    .sort((a, b) => RANK[b.decisao] - RANK[a.decisao] || b.score_final - a.score_final);
}

/** Entra na base o edital com pelo menos um segmento em "relevante" ou "revisar". */
export function worthStoring(evaluations: SegmentEvaluation[]) {
  return evaluations.some((entry) => entry.decisao !== "descartar");
}
