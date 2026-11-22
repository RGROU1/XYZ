import { termPatternSource } from "@/lib/server/scoring";

/**
 * Motor de exclusão do Radar, item a item.
 *
 * - Exclusão ABSOLUTA: regra determinística. O termo apareceu no item, o item sai. Sem modelo.
 * - Exclusão SEMÂNTICA: o termo marca o item como suspeito. Para cada ocorrência, uma janela de texto
 *   ao redor do termo é julgada por inferência textual (NLI): o trecho confirma a hipótese de exclusão
 *   (entailment), a contradiz (contradiction) ou não permite decidir (neutral).
 *
 * O juiz é injetado (interface NliJudge). Em produção, a recomendação é o Claude Haiku 5.5 com saída
 * estruturada; um modelo NLI open-source pode implementar a mesma interface se o volume justificar.
 * Sem juiz disponível, a exclusão semântica nunca descarta: manda para Revisar (falso negativo é o erro
 * mais caro para a SisnacMed).
 */

export type ExclusionStrength = "absoluta" | "semantica";
export type ExclusionAction = "descartar" | "revisar" | "manter";
export type NliLabel = "entailment" | "contradiction" | "neutral";

export type ExclusionTerm = {
  termo: string;
  forca: ExclusionStrength;
  /** O que a exclusão quer dizer, em uma frase (coluna observacao). Ex.: "serviço de fornecimento de refeições prontas". */
  descricao?: string | null;
};

export type TextWindow = { start: number; end: number; text: string; hits: Array<{ start: number; end: number }> };

export type NliInput = { premise: string; hypothesis: string; exclusionTerm: string; segmentName: string };
export type NliVerdict = { label: NliLabel; confidence: number; rationale?: string | null };
export interface NliJudge {
  judge(input: NliInput): Promise<NliVerdict>;
}

export type WindowDecision = { window: TextWindow; verdict: NliVerdict | null; action: ExclusionAction };
export type ExclusionDecision = {
  termo: string;
  forca: ExclusionStrength;
  acao: ExclusionAction;
  decidido_por: "regra" | "nli" | "sem_juiz";
  janelas: WindowDecision[];
};
export type ItemExclusionResult = { acao: ExclusionAction | null; decisoes: ExclusionDecision[] };

export const NLI_THRESHOLDS = { entailment: 0.8, contradiction: 0.7 } as const;
const DEFAULT_RADIUS = 240;

const DIACRITICS = /[̀-ͯ]/g;

/**
 * Normaliza como o motor de regras (sem acento, minúsculas, pontuação vira espaço, espaços colapsados),
 * guardando para cada caractere normalizado a posição no texto original. Isso permite citar o trecho exato.
 */
function normalizeWithMap(text: string) {
  let normalized = " ";
  const map: number[] = [-1];
  for (let index = 0; index < text.length; index += 1) {
    const folded = text[index].normalize("NFD").replace(DIACRITICS, "").toLocaleLowerCase("pt-BR").replace(/[^a-z0-9]/g, " ");
    for (const char of folded) {
      if (char === " " && normalized.endsWith(" ")) continue;
      normalized += char;
      map.push(index);
    }
  }
  if (!normalized.endsWith(" ")) { normalized += " "; map.push(text.length); }
  return { normalized, map };
}

/** Posições, no texto original, de cada ocorrência do termo (acento, caixa, hífen, singular e plural tolerados). */
export function findTermSpans(text: string, term: string): Array<{ start: number; end: number }> {
  const source = termPatternSource(term);
  if (!source || !text) return [];
  const { normalized, map } = normalizeWithMap(text);
  const pattern = new RegExp(`(?<= )${source}(?= )`, "g");
  const spans: Array<{ start: number; end: number }> = [];
  for (const match of normalized.matchAll(pattern)) {
    const first = match.index ?? 0;
    const last = first + match[0].length - 1;
    spans.push({ start: map[first], end: map[last] + 1 });
  }
  return spans;
}

/** Recua ou avança até um limite de palavra, para a janela não cortar palavras ao meio. */
function snap(text: string, position: number, direction: -1 | 1) {
  let cursor = Math.max(0, Math.min(text.length, position));
  while (cursor > 0 && cursor < text.length && /\S/.test(text[cursor - 1]) && /\S/.test(text[cursor])) cursor += direction;
  return cursor;
}

/** Janelas de contexto ao redor de cada ocorrência; janelas que se sobrepõem viram uma só. */
export function contextWindows(text: string, term: string, radius = DEFAULT_RADIUS): TextWindow[] {
  const spans = findTermSpans(text, term);
  const windows: TextWindow[] = [];
  for (const span of spans) {
    const start = snap(text, span.start - radius, -1);
    const end = snap(text, span.end + radius, 1);
    const previous = windows[windows.length - 1];
    if (previous && start <= previous.end) {
      previous.end = Math.max(previous.end, end);
      previous.hits.push(span);
    } else {
      windows.push({ start, end, text: "", hits: [span] });
    }
  }
  return windows.map((window) => ({ ...window, text: text.slice(window.start, window.end).trim() }));
}

/** Hipótese de exclusão em linguagem natural. Entailment = a exclusão se aplica a este trecho. */
export function hypothesisFor(exclusion: ExclusionTerm, segmentName: string) {
  const meaning = exclusion.descricao?.trim() || exclusion.termo;
  return `Este trecho trata de ${meaning}, e não da aquisição de equipamento ou produto da linha ${segmentName}.`;
}

/** Converte o veredito do NLI em ação. Confiança abaixo do limiar nunca descarta: vai para Revisar. */
export function actionFromVerdict(verdict: NliVerdict, thresholds = NLI_THRESHOLDS): ExclusionAction {
  if (verdict.label === "entailment" && verdict.confidence >= thresholds.entailment) return "descartar";
  if (verdict.label === "contradiction" && verdict.confidence >= thresholds.contradiction) return "manter";
  return "revisar";
}

/** Combina as janelas de um mesmo termo: só descarta se todas descartam; só anula se todas anulam. */
function combineWindows(actions: ExclusionAction[]): ExclusionAction {
  if (!actions.length) return "manter";
  if (actions.every((action) => action === "descartar")) return "descartar";
  if (actions.every((action) => action === "manter")) return "manter";
  return "revisar";
}

/** Combina os termos de um item: qualquer descarte decide; senão, qualquer revisão; senão, mantém. */
export function combineTerms(actions: ExclusionAction[]): ExclusionAction | null {
  if (!actions.length) return null;
  if (actions.includes("descartar")) return "descartar";
  if (actions.includes("revisar")) return "revisar";
  return "manter";
}

/**
 * Avalia todas as exclusões de um segmento sobre o texto de um item (ou do objeto, quando os itens
 * ainda não foram baixados). O juiz só é chamado para exclusões semânticas que de fato aparecem.
 */
export async function evaluateItemExclusions(
  itemText: string,
  exclusions: ExclusionTerm[],
  segmentName: string,
  judge?: NliJudge | null,
  radius = DEFAULT_RADIUS,
): Promise<ItemExclusionResult> {
  const decisions: ExclusionDecision[] = [];
  for (const exclusion of exclusions) {
    const windows = contextWindows(itemText, exclusion.termo, radius);
    if (!windows.length) continue;
    if (exclusion.forca === "absoluta") {
      decisions.push({ termo: exclusion.termo, forca: "absoluta", acao: "descartar", decidido_por: "regra", janelas: windows.map((window) => ({ window, verdict: null, action: "descartar" })) });
      continue;
    }
    if (!judge) {
      decisions.push({ termo: exclusion.termo, forca: "semantica", acao: "revisar", decidido_por: "sem_juiz", janelas: windows.map((window) => ({ window, verdict: null, action: "revisar" })) });
      continue;
    }
    const hypothesis = hypothesisFor(exclusion, segmentName);
    const judged: WindowDecision[] = [];
    for (const window of windows) {
      let verdict: NliVerdict | null = null;
      try {
        verdict = await judge.judge({ premise: window.text, hypothesis, exclusionTerm: exclusion.termo, segmentName });
      } catch {
        verdict = null; // Falha do juiz nunca descarta.
      }
      judged.push({ window, verdict, action: verdict ? actionFromVerdict(verdict) : "revisar" });
    }
    decisions.push({ termo: exclusion.termo, forca: "semantica", acao: combineWindows(judged.map((entry) => entry.action)), decidido_por: "nli", janelas: judged });
  }
  return { acao: combineTerms(decisions.map((decision) => decision.acao)), decisoes: decisions };
}
