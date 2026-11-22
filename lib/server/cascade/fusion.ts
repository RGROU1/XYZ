/**
 * Fusão de rankings por Reciprocal Rank Fusion (Cormack, Clarke e Büttcher, 2009).
 *
 * Uso no Radar: juntar a busca vetorial (pgvector/HNSW) e a busca textual (tsvector) na geração de
 * candidatos e na recuperação de trechos para o "Perguntar para a IA". O RRF combina posições, não
 * notas: por isso ele ordena candidatos, mas não substitui a nota de aderência (0 a 100), que precisa
 * ser calibrada e explicável.
 */

export const RRF_K = 60;

export type RankedList = {
  /** Nome da fonte, gravado na explicação (ex.: "vetorial", "textual"). */
  source: string;
  /** Identificadores em ordem de relevância (o primeiro é o melhor). Repetições são ignoradas. */
  ids: string[];
  /** Peso da fonte. Padrão 1. */
  weight?: number;
};

export type FusedHit = {
  id: string;
  score: number;
  /** Posição (1 = primeiro) em cada fonte em que o item apareceu. */
  ranks: Record<string, number>;
};

/**
 * RRF(d) = Σ_fontes peso / (k + posição_d).
 * Empates são desfeitos pela melhor posição individual e, depois, pelo identificador (resultado estável).
 */
export function reciprocalRankFusion(lists: RankedList[], k = RRF_K, limit = Number.POSITIVE_INFINITY): FusedHit[] {
  if (!Number.isFinite(k) || k < 0) throw new Error("k do RRF deve ser um número não negativo.");
  const hits = new Map<string, FusedHit>();
  for (const list of lists) {
    const weight = list.weight ?? 1;
    if (weight <= 0) continue;
    const seen = new Set<string>();
    let position = 0;
    for (const id of list.ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      position += 1;
      const hit = hits.get(id) ?? { id, score: 0, ranks: {} };
      hit.score += weight / (k + position);
      hit.ranks[list.source] = position;
      hits.set(id, hit);
    }
  }
  const bestRank = (hit: FusedHit) => Math.min(...Object.values(hit.ranks));
  return Array.from(hits.values())
    .sort((a, b) => b.score - a.score || bestRank(a) - bestRank(b) || a.id.localeCompare(b.id))
    .slice(0, limit);
}
