import { BAND_REVIEW, bandFor, CAP_EXCLUSION_CONFLICT, GENERIC_ONLY_SCORE, type Band } from "@/lib/server/scoring";
import type { ExclusionAction, ExclusionDecision } from "@/lib/server/cascade/exclusion";

/**
 * Score composto e payload de explicabilidade do Radar (cascata v4).
 *
 * Nota por item i e segmento s:
 *   base_i = 100 × Σ_c w_c × x_c / Σ_c w_c      (c ∈ componentes disponíveis: L, S, R)
 * L = lexical (regras âncora/contexto, 0–1), S = semântico (melhor cosseno item × perfil, normalizado 0–1),
 * R = reranker (cross-encoder, 0–1). Pesos iniciais, a calibrar: L 0,40 · S 0,25 · R 0,35.
 * Sem reranker: L 0,55 · S 0,45 (v3). Só regras: L 1,0 (motor atual).
 *
 * Regras, em ordem:
 *   1. Exclusão do item: descartar → 0; revisar → teto 40 e Revisar; manter → sem efeito (anotado).
 *   2. Sem âncora: S ≥ 0,80 ou R ≥ 0,80 → teto 70 e Revisar (resgate semântico, contra falso negativo).
 *      Só genérico → 10 e Revisar. Demais casos → teto 25.
 * Nota do edital = nota do melhor item (MaxSim no nível do item). Um item bom não é diluído por 80 itens
 * irrelevantes, e um item ruim não contamina o edital.
 * O juiz (Claude) só atua na zona cinzenta (30 a 79) e move a nota conforme a tabela de applyJudge.
 */

export const WEIGHTS = {
  completo: { L: 0.4, S: 0.25, R: 0.35 },
  semReranker: { L: 0.55, S: 0.45, R: 0 },
  soRegras: { L: 1, S: 0, R: 0 },
} as const;
export const SEMANTIC_RESCUE = 0.8;
export const CAP_WITHOUT_ANCHOR_V4 = 25;
export const CAP_SEMANTIC_RESCUE = 70;
export const UMBRELLA_MIN_ITEMS = 5;
export const UMBRELLA_MAX_SHARE = 0.2;

export type ItemSignals = {
  itemId: string;
  numero?: number | null;
  descricao: string;
  valor?: number | null;
  /** Componente lexical L, 0 a 1 (aderência do motor de regras / 100). */
  lexical: number;
  semantic?: number | null;
  rerank?: number | null;
  anchors: string[];
  contexts: string[];
  generic: string[];
  /** Perfil canônico mais parecido com o item, quando a camada semântica estiver ligada. */
  perfil?: string | null;
  exclusao?: { acao: ExclusionAction | null; decisoes: ExclusionDecision[] } | null;
};

export type JudgeVerdict = { relevante: "sim" | "nao" | "incerto"; confianca: "alta" | "media" | "baixa"; justificativa: string; trecho?: string | null };

export type Factor = { fator: string; detalhe: string; impacto: number };

export type ItemScore = {
  itemId: string;
  numero: number | null;
  descricao: string;
  valor: number | null;
  nota: number;
  revisar: boolean;
  componentes: { L: number; S: number | null; R: number | null };
  pesos: { L: number; S: number; R: number };
  regras: string[];
  elevaram: Factor[];
  reduziram: Factor[];
  termos: { ancoras: string[]; contextos: string[]; genericos: string[] };
  perfil: string | null;
  exclusoes: ExclusionDecision[];
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const has = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

export function weightsFor(signals: Pick<ItemSignals, "semantic" | "rerank">) {
  if (has(signals.semantic) && has(signals.rerank)) return WEIGHTS.completo;
  if (has(signals.semantic)) return WEIGHTS.semReranker;
  return WEIGHTS.soRegras;
}

export function scoreItem(signals: ItemSignals): ItemScore {
  const weights = weightsFor(signals);
  const L = clamp01(signals.lexical);
  const S = has(signals.semantic) ? clamp01(signals.semantic) : null;
  const R = has(signals.rerank) ? clamp01(signals.rerank) : null;
  const total = weights.L + (S === null ? 0 : weights.S) + (R === null ? 0 : weights.R);
  const contribution = { L: (100 * weights.L * L) / total, S: S === null ? 0 : (100 * weights.S * S) / total, R: R === null ? 0 : (100 * weights.R * R) / total };
  const base = contribution.L + contribution.S + contribution.R;

  const raised: Factor[] = [];
  const lowered: Factor[] = [];
  const rules: string[] = [];
  if (contribution.L > 0) raised.push({ fator: "termos", detalhe: [...signals.anchors, ...signals.contexts].join(", ") || "termos do Mapa", impacto: Math.round(contribution.L) });
  if (contribution.S > 0) raised.push({ fator: "semelhança", detalhe: signals.perfil ? `parecido com o perfil "${signals.perfil}"` : "parecido com o portfólio", impacto: Math.round(contribution.S) });
  if (contribution.R > 0) raised.push({ fator: "releitura", detalhe: "reranker confirmou a relação item × perfil", impacto: Math.round(contribution.R) });

  let score = base;
  let review = false;
  const hasAnchor = signals.anchors.length > 0;
  const rescued = (S ?? 0) >= SEMANTIC_RESCUE || (R ?? 0) >= SEMANTIC_RESCUE;
  const cap = (limit: number, rule: string, reason: string) => {
    if (score > limit) lowered.push({ fator: rule, detalhe: reason, impacto: -Math.round(score - limit) });
    score = Math.min(score, limit);
    rules.push(rule);
  };

  const action = signals.exclusao?.acao ?? null;
  if (action === "descartar") {
    lowered.push({ fator: "exclusao", detalhe: signals.exclusao!.decisoes.filter((d) => d.acao === "descartar").map((d) => d.termo).join(", "), impacto: -Math.round(score) });
    score = 0;
    rules.push("exclusao_descartou");
  } else {
    if (action === "revisar") { cap(CAP_EXCLUSION_CONFLICT, "exclusao_em_duvida", "termo de exclusão sem decisão segura"); review = true; }
    if (action === "manter") rules.push("exclusao_anulada");
    if (!hasAnchor) {
      if (rescued) { cap(CAP_SEMANTIC_RESCUE, "resgate_semantico", "sem termo âncora, mas muito parecido com o portfólio"); review = true; }
      else if (signals.generic.length) {
        if (score !== GENERIC_ONLY_SCORE) lowered.push({ fator: "so_generico", detalhe: "só termo genérico, sem produto SisnacMed", impacto: Math.round(GENERIC_ONLY_SCORE - score) });
        score = GENERIC_ONLY_SCORE; rules.push("so_generico"); review = true;
      }
      else cap(CAP_WITHOUT_ANCHOR_V4, "sem_ancora", "nenhum termo âncora do segmento");
    }
  }
  return {
    itemId: signals.itemId,
    numero: signals.numero ?? null,
    descricao: signals.descricao,
    valor: signals.valor ?? null,
    nota: Math.round(score),
    revisar: review,
    componentes: { L, S, R },
    pesos: { L: weights.L, S: S === null ? 0 : weights.S, R: R === null ? 0 : weights.R },
    regras: rules,
    elevaram: raised,
    reduziram: lowered,
    termos: { ancoras: signals.anchors, contextos: signals.contexts, genericos: signals.generic },
    perfil: signals.perfil ?? null,
    exclusoes: signals.exclusao?.decisoes ?? [],
  };
}

/** Efeito do juiz, só na zona cinzenta (30 a 79). */
export function applyJudge(score: number, verdict: JudgeVerdict | null) {
  if (!verdict || score < BAND_REVIEW || score >= 80) return score;
  if (verdict.relevante === "sim" && verdict.confianca === "alta") return Math.max(score, 80);
  if (verdict.relevante === "sim" && verdict.confianca === "media") return Math.max(score, 65);
  if (verdict.relevante === "nao" && verdict.confianca === "alta") return Math.min(score, 20);
  if (verdict.relevante === "nao" && verdict.confianca === "media") return Math.min(score, 35);
  return score;
}

export type Confidence = "alta" | "media" | "baixa";

/** Confiança da nota: alta quando os sinais concordam e há itens; baixa quando divergem ou só há o objeto. */
export function confidenceFor(best: ItemScore, itemsAvailable: boolean, judge: JudgeVerdict | null): Confidence {
  const values = [best.componentes.L, best.componentes.S, best.componentes.R].filter(has);
  const spread = values.length > 1 ? Math.max(...values) - Math.min(...values) : 0;
  if (!itemsAvailable || spread > 0.5 || judge?.relevante === "incerto") return "baixa";
  if (values.length >= 2 && spread <= 0.3 && (!judge || judge.confianca === "alta")) return "alta";
  return "media";
}

export type ExplainabilityPayload = {
  versao_motor: "cascata-v4";
  segmento: { id: string; nome: string };
  nota: number;
  faixa: Band;
  revisar: boolean;
  confianca: Confidence;
  pesos: { L: number; S: number; R: number };
  componentes: { lexical: number; semantico: number | null; reranker: number | null; juiz: JudgeVerdict | null };
  itens_gatilho: Array<{ item: string; numero: number | null; descricao: string; valor: number | null; nota: number; perfil: string | null; termos: string[] }>;
  elevaram: Factor[];
  reduziram: Factor[];
  exclusoes: Array<{ item: string; termo: string; forca: string; acao: ExclusionAction; decidido_por: string; trecho: string; veredito: string | null; confianca: number | null; justificativa: string | null }>;
  guarda_chuva: { itens_total: number; itens_relevantes: number; participacao_itens: number; participacao_valor: number | null; sinalizado: boolean };
  regras: string[];
  fonte_itens: "itens_pncp" | "objeto";
};

/**
 * Agrega os itens de um edital em um segmento e monta o payload da tela.
 * O edital só é descartado por exclusão quando todos os itens com algum sinal positivo foram descartados.
 */
export function explainEdital(
  segment: { id: string; nome: string },
  items: ItemSignals[],
  options: { itemsFromPncp: boolean; judge?: JudgeVerdict | null } = { itemsFromPncp: false },
): ExplainabilityPayload {
  const scored = items.map(scoreItem).sort((a, b) => b.nota - a.nota || Number(b.revisar) - Number(a.revisar));
  const empty = scoreItem({ itemId: "-", descricao: "", lexical: 0, anchors: [], contexts: [], generic: [] });
  const best = scored[0] ?? empty;
  const judge = options.judge ?? null;
  const score = Math.round(applyJudge(best.nota, judge));
  const review = best.revisar || (judge?.relevante === "incerto" && score >= BAND_REVIEW);
  const triggers = scored.filter((item) => item.nota >= BAND_REVIEW || item.revisar);
  const totalValue = items.reduce((sum, item) => sum + (has(item.valor) ? item.valor : 0), 0);
  const triggerValue = triggers.reduce((sum, item) => sum + (has(item.valor) ? item.valor : 0), 0);
  const share = items.length ? triggers.length / items.length : 0;
  const raised = [...best.elevaram];
  const lowered = [...best.reduziram];
  if (judge && score !== best.nota) (score > best.nota ? raised : lowered).push({ fator: "juiz", detalhe: judge.justificativa, impacto: score - best.nota });
  return {
    versao_motor: "cascata-v4",
    segmento: segment,
    nota: score,
    faixa: bandFor(score, review),
    revisar: review,
    confianca: confidenceFor(best, options.itemsFromPncp, judge),
    pesos: best.pesos,
    componentes: { lexical: best.componentes.L, semantico: best.componentes.S, reranker: best.componentes.R, juiz: judge },
    itens_gatilho: triggers.slice(0, 10).map((item) => ({ item: item.itemId, numero: item.numero, descricao: item.descricao.slice(0, 300), valor: item.valor, nota: item.nota, perfil: item.perfil, termos: [...item.termos.ancoras, ...item.termos.contextos] })),
    elevaram: raised,
    reduziram: lowered,
    exclusoes: scored.flatMap((item) => item.exclusoes.flatMap((decision) => decision.janelas.map((window) => ({
      item: item.itemId,
      termo: decision.termo,
      forca: decision.forca,
      acao: decision.acao,
      decidido_por: decision.decidido_por,
      trecho: window.window.text.slice(0, 500),
      veredito: window.verdict?.label ?? null,
      confianca: window.verdict?.confidence ?? null,
      justificativa: window.verdict?.rationale ?? null,
    })))),
    guarda_chuva: {
      itens_total: items.length,
      itens_relevantes: triggers.length,
      participacao_itens: Math.round(share * 1000) / 1000,
      participacao_valor: totalValue > 0 ? Math.round((triggerValue / totalValue) * 1000) / 1000 : null,
      sinalizado: items.length >= UMBRELLA_MIN_ITEMS && triggers.length > 0 && share <= UMBRELLA_MAX_SHARE,
    },
    regras: best.regras,
    fonte_itens: options.itemsFromPncp ? "itens_pncp" : "objeto",
  };
}
