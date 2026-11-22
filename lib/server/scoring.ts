import { REGIONS } from "@/lib/shared/constants";

export type TermType = "ancora" | "contexto" | "exclusao" | "generico";
export type ExclusionStrength = "absoluta" | "semantica";
type Term = { termo: string; peso: number; grupo_vocabulario_id: string; tipo?: TermType | string | null; forca_exclusao?: ExclusionStrength | string | null };
type Segment = { id: string; nome: string; grupo_vocabulario_id: string };
/** Raridade de cada termo na base (expressão normalizada → fator entre 0,25 e 1). Sem mapa, todo termo vale 1. */
export type IdfMap = Record<string, number>;

export function normalizeTerm(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
}

/** Teto de aderência quando o edital não tem nenhum termo âncora do segmento (mantido para compatibilidade). */
export const CAP_WITHOUT_ANCHOR = 25;
/** Nota de um edital que só casou termo genérico: fica fora da lista principal, mas vai para Revisar. */
export const GENERIC_ONLY_SCORE = 10;
/** Teto quando uma exclusão semântica aparece junto com um termo âncora: o edital vai para Revisar. */
export const CAP_EXCLUSION_CONFLICT = 40;
/** Faixas do Radar. */
export const BAND_HIGH = 80;
export const BAND_REVIEW = 30;
/** Peso relativo de um termo de contexto: ele reforça, mas sozinho não prova o produto. */
const CONTEXT_FACTOR = 0.5;
const IDF_MIN = 0.25;
/** Abaixo deste número de editais na base, a raridade não é estimada (todo termo vale 1). */
const IDF_MIN_DOCS = 50;

export function searchText(value: string) {
  return normalizeTerm(value).replace(/[^a-z0-9]+/g, " ").trim();
}

/** Aceita singular e plural de cada palavra ("seringa" acha "seringas"; "injeção" acha "injeções"). */
function wordPattern(word: string) {
  if (word.length < 3 || /\d$/.test(word)) return word;
  const forms = new Set([word, `${word}s`, `${word}es`]);
  if (word.endsWith("ao")) { forms.add(`${word.slice(0, -2)}oes`); forms.add(`${word.slice(0, -2)}aes`); }
  if (/[aeo]l$/.test(word)) forms.add(`${word.slice(0, -1)}is`);
  if (word.endsWith("m")) forms.add(`${word.slice(0, -1)}ns`);
  if (word.endsWith("s")) forms.add(word.slice(0, -1));
  return `(?:${Array.from(forms).join("|")})`;
}
const patternCache = new Map<string, RegExp>();
function matcher(needle: string) {
  let pattern = patternCache.get(needle);
  if (!pattern) { pattern = new RegExp(` ${needle.split(" ").map(wordPattern).join(" ")} `); patternCache.set(needle, pattern); }
  return pattern;
}

/** Padrão de busca do termo (sem os espaços das bordas), com a mesma tolerância do motor. Vazio se o termo não tiver letras ou números. */
export function termPatternSource(term: string) {
  const needle = searchText(term);
  return needle ? needle.split(" ").map(wordPattern).join(" ") : "";
}

/** Diz se a expressão aparece no texto, com a mesma tolerância do motor (acento, caixa, hífen, singular e plural). */
export function containsTerm(text: string, term: string) {
  const needle = searchText(term);
  return Boolean(needle) && matcher(needle).test(` ${searchText(text)} `);
}

function specificity(needle: string) {
  const words = needle.split(" ").length;
  return words >= 3 ? 2.4 : words === 2 ? 1.8 : 1.2;
}

export function termType(term: Pick<Term, "tipo">): TermType {
  return term.tipo === "contexto" || term.tipo === "exclusao" || term.tipo === "generico" ? term.tipo : "ancora";
}

function exclusionStrength(term: Term): ExclusionStrength {
  return term.forca_exclusao === "absoluta" ? "absoluta" : "semantica";
}

/**
 * Raridade dos termos na base: idf = ln(N / (1 + df)) / ln(N), limitada entre 0,25 e 1.
 * Termo que aparece em muitos editais pesa menos que termo raro.
 */
export function computeIdf(texts: string[], terms: Array<Pick<Term, "termo">>): IdfMap {
  const docs = texts.map((text) => ` ${searchText(text)} `);
  const total = docs.length;
  if (total < IDF_MIN_DOCS) return {};
  const result: IdfMap = {};
  for (const term of terms) {
    const needle = searchText(term.termo);
    if (!needle || needle in result) continue;
    const pattern = matcher(needle);
    const df = docs.reduce((sum, doc) => sum + (pattern.test(doc) ? 1 : 0), 0);
    const value = Math.log(total / (1 + df)) / Math.log(total);
    result[needle] = Math.round(Math.min(1, Math.max(IDF_MIN, value)) * 1000) / 1000;
  }
  return result;
}

/** Códigos das regras aplicadas, gravados com a nota para explicar o número ao usuário. */
export type RuleCode =
  | "exclusao_absoluta"
  | "exclusao_semantica"
  | "exclusao_em_conflito"
  | "so_generico"
  | "so_contexto"
  | "contexto_reforca_ancora"
  | "termo_comum_pesa_menos"
  | "triagem_ia_contexto";

export const RULE_LABELS: Record<RuleCode, string> = {
  exclusao_absoluta: "Descartado: termo de exclusão absoluta",
  exclusao_semantica: "Descartado: termo de exclusão, sem produto SisnacMed no texto",
  exclusao_em_conflito: "Limitado a 40%: termo de exclusão junto com produto SisnacMed. Revisar",
  so_generico: "Limitado a 10%: só termo genérico, sem produto SisnacMed. Revisar",
  so_contexto: "Não pontua: só termo de contexto, sem produto SisnacMed",
  contexto_reforca_ancora: "Termos de contexto reforçaram o produto encontrado",
  termo_comum_pesa_menos: "Termo comum na base pesou menos",
  triagem_ia_contexto: "Sem termo literal do Mapa; a leitura por contexto da IA indicou produto do ramo. Revisar",
};

export type Band = "alta" | "revisar" | "descartado";
export function bandFor(score: number, review: boolean): Band {
  if (score >= BAND_HIGH) return "alta";
  if (review || score >= BAND_REVIEW) return "revisar";
  return "descartado";
}

/**
 * Índice de aderência por segmento (0 a 100).
 * E(s) = Σ âncoras esp × idf × peso + Σ contextos 0,5 × esp × idf × peso (só quando há âncora). Genéricos não somam.
 * Aderência = 100 × (1 − e^(−E/3)).
 * Exclusão absoluta zera. Exclusão semântica zera sem âncora; com âncora, limita a 40% e manda para Revisar.
 * Só genérico: 10% e Revisar. Só contexto: zero.
 */
export function scoreBySegment(text: string, terms: Term[], segments: Segment[], idf: IdfMap = {}) {
  const haystack = ` ${searchText(text)} `;
  return segments.map((segment) => {
    const seen = new Set<string>();
    const matched = terms.filter((term) => {
      if (term.grupo_vocabulario_id !== segment.grupo_vocabulario_id) return false;
      const needle = searchText(term.termo);
      if (!needle || seen.has(needle) || !matcher(needle).test(haystack)) return false;
      seen.add(needle);
      return true;
    });
    const excluded = matched.filter((term) => termType(term) === "exclusao");
    const generic = matched.filter((term) => termType(term) === "generico");
    const anchors = matched.filter((term) => termType(term) === "ancora");
    const contexts = matched.filter((term) => termType(term) === "contexto");
    const hasAnchor = anchors.length > 0;
    const counted = hasAnchor ? [...anchors, ...contexts] : [];
    // Expressões contidas em outras mais longas descrevem a mesma evidência e contam uma vez.
    const independent = counted.filter((term) => {
      const needle = searchText(term.termo);
      return !counted.some((other) => {
        const candidate = searchText(other.termo);
        return candidate !== needle && ` ${candidate} `.includes(` ${needle} `);
      });
    });
    const reasons: RuleCode[] = [];
    const evidence = independent.reduce((sum, term) => {
      const needle = searchText(term.termo);
      const factor = termType(term) === "contexto" ? CONTEXT_FACTOR : 1;
      const rarity = idf[needle] ?? 1;
      if (rarity < 0.6 && !reasons.includes("termo_comum_pesa_menos")) reasons.push("termo_comum_pesa_menos");
      return sum + specificity(needle) * rarity * Number(term.peso || 1) * factor;
    }, 0);
    if (hasAnchor && contexts.length) reasons.push("contexto_reforca_ancora");
    const lexical = Math.round(100 * (1 - Math.exp(-evidence / 3)));

    let score = Math.min(100, lexical);
    let review = false;
    const absolute = excluded.filter((term) => exclusionStrength(term) === "absoluta");
    if (absolute.length) {
      score = 0; reasons.unshift("exclusao_absoluta");
    } else if (excluded.length) {
      if (hasAnchor) { score = Math.min(score, CAP_EXCLUSION_CONFLICT); review = true; reasons.unshift("exclusao_em_conflito"); }
      else { score = 0; reasons.unshift("exclusao_semantica"); }
    } else if (!hasAnchor && generic.length) {
      score = GENERIC_ONLY_SCORE; review = true; reasons.unshift("so_generico");
    } else if (!hasAnchor && contexts.length) {
      score = 0; reasons.unshift("so_contexto");
    }
    const positive = [...anchors, ...contexts, ...generic];
    return {
      segmentId: segment.id,
      score,
      lexical,
      review,
      band: bandFor(score, review),
      reasons,
      terms: positive.map((term) => term.termo),
      matched: positive,
      anchors: anchors.map((term) => term.termo),
      contexts: contexts.map((term) => term.termo),
      generic: generic.map((term) => term.termo),
      excludedBy: excluded.map((term) => term.termo),
      hasAnchor,
    };
  }).sort((a, b) => b.score - a.score || Number(b.review) - Number(a.review) || b.matched.length - a.matched.length);
}

export type SegmentScore = ReturnType<typeof scoreBySegment>[number];

/** Resumo gravado com o edital (coluna analise_json) para explicar a nota na tela. */
export function analysisFor(scores: SegmentScore[], hasIdf: boolean, triagem: unknown = null) {
  const primary = scores[0];
  return {
    triagem_ia: triagem,
    versao_motor: "regras-v3",
    faixa: primary ? primary.band : "descartado",
    revisar: primary?.review ?? false,
    segmento: primary && (primary.score > 0 || primary.review) ? primary.segmentId : null,
    lexical: primary?.lexical ?? 0,
    regras: primary?.reasons ?? [],
    ancoras: primary?.anchors ?? [],
    contextos: primary?.contexts ?? [],
    genericos: primary?.generic ?? [],
    exclusoes: primary?.excludedBy ?? [],
    raridade_aplicada: hasIdf,
    segmentos: scores.filter((entry) => entry.score > 0 || entry.review || entry.excludedBy.length).map((entry) => ({ id: entry.segmentId, nota: entry.score, faixa: entry.band, regras: entry.reasons })),
  };
}

/**
 * Regra de entrada na base: só entra edital com ÂNCORA (produto específico da SisnacMed) em algum segmento.
 * Palavra solta não puxa edital: genérico sozinho, contexto sozinho e exclusão sem âncora ficam de fora.
 * O que não tem âncora só entra se a leitura por contexto da IA confirmar (ver cascade/context-triage).
 */
export function worthKeeping(scores: SegmentScore[]) {
  return scores.some((entry) => entry.hasAnchor);
}

export function scoreOpportunity(text: string, terms: Term[], segments: Segment[], idf: IdfMap = {}) {
  const scores = scoreBySegment(text, terms, segments, idf);
  const winner = scores[0];
  return {
    score: winner?.score ?? 0,
    segmentId: winner && (winner.score > 0 || winner.review) ? winner.segmentId : null,
    band: winner?.band ?? "descartado",
    review: winner?.review ?? false,
    reasons: winner?.reasons ?? [],
    matches: winner?.matched ?? [],
    all: scores.filter((entry) => entry.score > 0).map((entry) => ({ segmentId: entry.segmentId, score: entry.score })),
  };
}

export function regionForUf(uf?: string | null) {
  return uf ? REGIONS[uf.toUpperCase()] ?? "Não informado" : "Não informado";
}

export function pncpDate(value: Date) {
  return `${value.getUTCFullYear()}${String(value.getUTCMonth() + 1).padStart(2, "0")}${String(value.getUTCDate()).padStart(2, "0")}`;
}

export function parsePncpDate(value?: string | null, endOfDay = false) {
  if (!value) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T${endOfDay ? "23:59:59" : "00:00:00"}-03:00` : value;
  const withBrazilOffset = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(normalized) ? `${normalized}-03:00` : normalized;
  const result = new Date(withBrazilOffset);
  return Number.isNaN(result.getTime()) ? null : result.toISOString();
}

export function safeNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
