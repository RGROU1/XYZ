import type { FusedHit } from "@/lib/server/cascade/fusion";

/**
 * RAG de alta fidelidade do "Perguntar para a IA".
 *
 * - Pai-filho: o texto de cada anexo vira SEÇÕES (pais: cláusula, item, lote, anexo) e cada seção vira
 *   TRECHOS curtos (filhos). A busca acontece nos filhos (precisão); o modelo recebe os pais (contexto).
 * - Abstenção antes do modelo: sem trecho com evidência mínima, a resposta é "não encontrei", sem custo.
 * - Abstenção depois do modelo: frase com número, data, prazo ou valor sem citação é marcada como não
 *   confirmada; resposta sem nenhuma citação vira "não encontrei".
 *
 * Quando o edital cabe inteiro no limite da API (até 10 documentos e cerca de 22 MB, PR 13), o Claude lê
 * os PDFs completos com citações por página e a recuperação é dispensada. Este módulo atende os editais
 * maiores e as perguntas sobre vários editais.
 */

export type Page = { page: number; text: string };
export type Section = { id: string; documento: string; titulo: string; paginaInicio: number; paginaFim: number; texto: string };
export type Chunk = { id: string; parentId: string; documento: string; pagina: number; ordem: number; texto: string };

const HEADING = /^\s*((?:CL[ÁA]USULA|CAP[ÍI]TULO|SE[ÇC][ÃA]O|ANEXO|LOTE|ITEM|GRUPO)\b[^\n]{0,120}|\d{1,2}(?:\.\d{1,2}){0,3}[.)]?\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][^\n]{2,120})$/;
const MAX_SECTION_CHARS = 6000;

/** Divide as páginas em seções pelos títulos do documento (cláusulas, itens, lotes, anexos). */
export function splitIntoSections(documento: string, pages: Page[]): Section[] {
  const sections: Section[] = [];
  let current: Section | null = null;
  const push = () => { if (current && current.texto.trim()) sections.push({ ...current, texto: current.texto.trim() }); };
  for (const { page, text } of pages) {
    for (const line of text.split(/\r?\n/)) {
      const heading = HEADING.test(line) && line.trim().length <= 140;
      const tooLong = current !== null && current.texto.length + line.length > MAX_SECTION_CHARS;
      if (heading || tooLong || current === null) {
        push();
        const title: string = heading ? line.trim() : current?.titulo ? `${current.titulo} (continuação)` : "Início do documento";
        current = { id: `${documento}#${sections.length + 1}`, documento, titulo: title, paginaInicio: page, paginaFim: page, texto: "" };
      }
      current!.texto += `${line}\n`;
      current!.paginaFim = page;
    }
  }
  push();
  return sections;
}

/** Corta cada seção em trechos de até ~900 caracteres, em limites de frase, com sobreposição. */
export function childChunks(section: Section, pages: Page[], size = 900, overlap = 150): Chunk[] {
  const sentences = section.texto.split(/(?<=[.;:!?])\s+|\n{2,}/).map((sentence) => sentence.trim()).filter(Boolean);
  const chunks: Chunk[] = [];
  let buffer = "";
  const flush = () => {
    if (!buffer.trim()) return;
    const text = buffer.trim();
    chunks.push({ id: `${section.id}.${chunks.length + 1}`, parentId: section.id, documento: section.documento, pagina: pageOf(text, section, pages), ordem: chunks.length + 1, texto: text });
    buffer = text.length > overlap ? text.slice(text.length - overlap).replace(/^\S*\s/, "") : "";
  };
  for (const sentence of sentences) {
    if (buffer.length + sentence.length + 1 > size && buffer.length > overlap) flush();
    buffer += `${sentence} `;
  }
  flush();
  return chunks;
}

/** Página em que o trecho começa (procura os primeiros 60 caracteres nas páginas da seção). */
function pageOf(text: string, section: Section, pages: Page[]) {
  const probe = text.slice(0, 60);
  const found = pages.find((page) => page.page >= section.paginaInicio && page.page <= section.paginaFim && page.text.includes(probe));
  return found?.page ?? section.paginaInicio;
}

export type SelectedContext = { parents: Section[]; chunks: Chunk[]; chars: number };

/**
 * Escolhe as seções-pai a partir dos trechos ordenados pelo RRF (e, se houver, pelo reranker),
 * sem repetir seção e respeitando o orçamento de caracteres enviado ao modelo.
 */
export function selectContext(ranked: FusedHit[], chunks: Map<string, Chunk>, sections: Map<string, Section>, budgetChars = 24000, maxParents = 8): SelectedContext {
  const parents: Section[] = [];
  const used: Chunk[] = [];
  const seen = new Set<string>();
  let chars = 0;
  for (const hit of ranked) {
    const chunk = chunks.get(hit.id);
    if (!chunk) continue;
    used.push(chunk);
    if (seen.has(chunk.parentId)) continue;
    const parent = sections.get(chunk.parentId);
    if (!parent || chars + parent.texto.length > budgetChars) continue;
    seen.add(chunk.parentId);
    parents.push(parent);
    chars += parent.texto.length;
    if (parents.length >= maxParents) break;
  }
  return { parents, chunks: used, chars };
}

export const NO_EVIDENCE = "Não encontrei essa informação nos documentos lidos deste edital.";

/**
 * Abstenção antes de chamar o modelo. Com reranker: a melhor nota precisa passar do limiar.
 * Sem reranker: o melhor trecho precisa aparecer nas duas buscas (vetorial e textual) entre os 20 primeiros,
 * ou ser o 1º de uma delas.
 */
export function hasEvidence(ranked: FusedHit[], rerankTop?: number | null, threshold = 0.3) {
  if (!ranked.length) return false;
  if (typeof rerankTop === "number") return rerankTop >= threshold;
  const ranks = Object.values(ranked[0].ranks);
  return ranks.length >= 2 ? Math.max(...ranks) <= 20 : ranks[0] === 1;
}

export type CitedBlock = { text: string; citations: Array<{ documento: string; pagina: number | null; trecho: string }> };
export type GroundedAnswer = {
  status: "respondida" | "parcial" | "sem_evidencia";
  blocos: Array<CitedBlock & { confirmado: boolean }>;
  citacoes: number;
  nao_confirmados: number;
};

/** Frase com número, data, prazo, valor ou percentual: precisa de citação. */
const FACTUAL = /\d|R\$|%|\b(?:prazo|dias?|meses|anos?|valor|quantidade|unidades?)\b/i;

/** Controle de alucinação depois da resposta: toda afirmação factual precisa estar ancorada em trecho citado. */
export function enforceGrounding(blocks: CitedBlock[]): GroundedAnswer {
  const totalCitations = blocks.reduce((sum, block) => sum + block.citations.length, 0);
  if (!totalCitations) return { status: "sem_evidencia", blocos: [{ text: NO_EVIDENCE, citations: [], confirmado: true }], citacoes: 0, nao_confirmados: 0 };
  const checked = blocks.map((block) => ({ ...block, confirmado: block.citations.length > 0 || !FACTUAL.test(block.text) }));
  const unconfirmed = checked.filter((block) => !block.confirmado).length;
  return { status: unconfirmed ? "parcial" : "respondida", blocos: checked, citacoes: totalCitations, nao_confirmados: unconfirmed };
}
