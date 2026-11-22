import { REGIONS } from "@/lib/shared/constants";

type TermType = "ancora" | "contexto" | "exclusao";
type Term = { termo: string; peso: number; grupo_vocabulario_id: string; tipo?: TermType | string | null };
type Segment = { id: string; nome: string; grupo_vocabulario_id: string };

export function normalizeTerm(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
}

/** Teto de aderência quando o edital não tem nenhum termo âncora do segmento. */
export const CAP_WITHOUT_ANCHOR = 25;
/** Peso relativo de um termo de contexto: ele reforça, mas sozinho não prova o produto. */
const CONTEXT_FACTOR = 0.5;

function searchText(value: string) {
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

function specificity(needle: string) {
  const words = needle.split(" ").length;
  return words >= 3 ? 2.4 : words === 2 ? 1.8 : 1.2;
}

function termType(term: Term): TermType {
  return term.tipo === "contexto" || term.tipo === "exclusao" ? term.tipo : "ancora";
}

/**
 * Índice de aderência por segmento (0 a 100).
 * E(s) = soma de especificidade × peso dos termos encontrados (contexto vale metade).
 * Aderência = 100 × (1 − e^(−E/3)). Sem âncora, o teto é 25%. Um termo de exclusão zera o segmento.
 */
export function scoreBySegment(text: string, terms: Term[], segments: Segment[]) {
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
    const positive = matched.filter((term) => termType(term) !== "exclusao");
    // Expressões contidas em outras mais longas descrevem a mesma evidência e contam uma vez.
    const independent = positive.filter((term) => {
      const needle = searchText(term.termo);
      return !positive.some((other) => {
        const candidate = searchText(other.termo);
        return candidate !== needle && ` ${candidate} `.includes(` ${needle} `);
      });
    });
    const evidence = independent.reduce((sum, term) => {
      const factor = termType(term) === "contexto" ? CONTEXT_FACTOR : 1;
      return sum + specificity(searchText(term.termo)) * Number(term.peso || 1) * factor;
    }, 0);
    const hasAnchor = positive.some((term) => termType(term) === "ancora");
    const index = Math.round(100 * (1 - Math.exp(-evidence / 3)));
    const score = excluded.length ? 0 : hasAnchor ? Math.min(100, index) : Math.min(CAP_WITHOUT_ANCHOR, index);
    return {
      segmentId: segment.id,
      score,
      terms: positive.map((term) => term.termo),
      matched: positive,
      excludedBy: excluded.map((term) => term.termo),
      hasAnchor,
    };
  }).sort((a, b) => b.score - a.score);
}

export function scoreOpportunity(text: string, terms: Term[], segments: Segment[]) {
  const scores = scoreBySegment(text, terms, segments);
  const winner = scores[0];
  return {
    score: winner?.score ?? 0,
    segmentId: winner && winner.score > 0 ? winner.segmentId : null,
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
