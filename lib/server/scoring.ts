import { REGIONS } from "@/lib/shared/constants";

type Term = { termo: string; peso: number; grupo_vocabulario_id: string };
type Segment = { id: string; nome: string; grupo_vocabulario_id: string };

export function normalizeTerm(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
}

const BROAD_TERMS = new Set([
  "supply", "rfid", "locker", "rss", "fracionadora", "carro de transporte",
  "controle de materiais", "vasos sanguineos", "laser co2", "prato liso",
  "copo reutilizavel", "ribbon", "equipamentos diversos para servicos profissionais",
]);

function searchText(value: string) {
  return normalizeTerm(value).replace(/[^a-z0-9]+/g, " ").trim();
}

export function scoreBySegment(text: string, terms: Term[], segments: Segment[]) {
  const haystack = ` ${searchText(text)} `;
  return segments.map((segment) => {
    const seen = new Set<string>();
    const matched = terms.filter((term) => {
      if (term.grupo_vocabulario_id !== segment.grupo_vocabulario_id) return false;
      const needle = searchText(term.termo);
      if (!needle || seen.has(needle) || !haystack.includes(` ${needle} `)) return false;
      seen.add(needle);
      return true;
    });
    // Nested expressions describe the same evidence and count once in the score.
    const independent = matched.filter((term) => {
      const needle = searchText(term.termo);
      return !matched.some((other) => {
        const candidate = searchText(other.termo);
        return candidate !== needle && ` ${candidate} `.includes(` ${needle} `);
      });
    });
    const evidence = independent.reduce((sum, term) => {
      const needle = searchText(term.termo);
      const words = needle.split(" ").length;
      const specificity = BROAD_TERMS.has(needle) ? 0.25 : words >= 3 ? 2.4 : words === 2 ? 1.8 : 1.2;
      return sum + specificity * Number(term.peso || 1);
    }, 0);
    const specific = independent.some((term) => !BROAD_TERMS.has(searchText(term.termo)));
    // This is a lexical triage index, independent of the number of synonyms.
    const index = Math.round(100 * (1 - Math.exp(-evidence / 3)));
    const score = specific ? Math.min(100, index) : Math.min(25, index);
    return { segmentId: segment.id, score, terms: matched.map((term) => term.termo), matched };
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
