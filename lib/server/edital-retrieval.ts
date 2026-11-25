/**
 * Seleção dos trechos do edital que respondem a uma pergunta.
 *
 * Em vez de enviar todos os anexos ao Claude a cada pergunta, o Radar procura nos trechos já extraídos
 * (tabela edital_chunks) os que tratam do assunto perguntado e envia só esses. A busca é lexical (BM25)
 * com normalização de acentos, radical simples do português e sinônimos de termos de licitação.
 * O módulo não depende de banco nem de rede, para poder ser testado isoladamente.
 */

export type EditalChunk = { documentId: string; document: string; page: number | null; index: number; content: string };
export type ScoredChunk = EditalChunk & { score: number };

const STOPWORDS = new Set(
  "a ao aos as com como da das de do dos e ela ele em entre essa esse esta este eu foi ha isso la mais mas me na nas no nos o os ou para pela pelas pelo pelos por qual quais quando que quem se sem ser seu sua sao tem um uma uns umas voce vai vou sobre ate tambem ja nao sim muito pode deve devo edital licitacao pregao favor gostaria saber preciso existe existem algum alguma algo isto aqui onde".split(" "),
);

/** Remove acentos e pontuação; mantém letras e números em minúsculas. */
export function normalizeText(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Radical simples: tira plural comum e corta em 6 letras (entrega/entregue/entregas → entreg). */
export function stem(token: string) {
  let t = token;
  if (t.length > 4) {
    if (t.endsWith("coes")) t = `${t.slice(0, -4)}cao`;
    else if (t.endsWith("oes") || t.endsWith("aes")) t = `${t.slice(0, -3)}ao`;
    else if (t.endsWith("ais")) t = `${t.slice(0, -3)}al`;
    else if (t.endsWith("eis")) t = `${t.slice(0, -3)}el`;
    else if (t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
  }
  return t.length > 6 ? t.slice(0, 6) : t;
}

export function tokenize(value: string) {
  return normalizeText(value).split(" ").filter((t) => t.length >= 2 && !STOPWORDS.has(t) && !/^\d{1,2}$/.test(t)).map(stem);
}

/**
 * Sinônimos de conceitos frequentes em perguntas sobre editais. Cada grupo é expandido quando
 * qualquer um de seus termos aparece na pergunta. Os termos passam pelo mesmo radical da busca.
 */
const SYNONYM_GROUPS: string[][] = [
  ["prazo", "entrega", "entregar", "fornecimento", "dias", "cronograma", "recebimento"],
  ["local", "endereco", "entrega", "almoxarifado"],
  ["vigencia", "validade", "duracao", "meses", "prorrogacao", "contrato"],
  ["valor", "preco", "estimado", "orcamento", "custo", "reais", "global", "unitario", "maximo"],
  ["sessao", "abertura", "data", "horario", "hora", "disputa", "lances", "propostas"],
  ["habilitacao", "documentos", "documentacao", "certidao", "atestado", "qualificacao", "capacidade", "tecnica"],
  ["anvisa", "registro", "sanitario", "licenca", "afe", "boas", "praticas"],
  ["amostra", "prova", "conceito", "demonstracao", "teste", "catalogo", "folder", "prospecto"],
  ["garantia", "assistencia", "tecnica", "manutencao", "suporte", "treinamento", "instalacao"],
  ["pagamento", "nota", "fiscal", "faturamento", "liquidacao"],
  ["penalidade", "multa", "sancao", "advertencia", "impedimento"],
  ["impugnacao", "esclarecimento", "recurso", "pedido"],
  ["quantidade", "quantitativo", "unidades", "itens", "lote", "lotes", "item", "objeto", "especificacao", "descricao"],
  ["criterio", "julgamento", "menor", "preco", "desconto", "maior"],
  ["me", "epp", "microempresa", "pequeno", "porte", "exclusivo", "cota", "reservada"],
  ["consorcio", "subcontratacao", "participacao", "vedada", "vedado"],
  ["ata", "registro", "precos", "adesao", "carona"],
];
const SYNONYMS = new Map<string, Set<string>>();
for (const group of SYNONYM_GROUPS) {
  const stems = group.map(stem);
  for (const s of stems) {
    const set = SYNONYMS.get(s) ?? new Set<string>();
    stems.forEach((other) => other !== s && set.add(other));
    SYNONYMS.set(s, set);
  }
}

/** Assuntos usados para o resumo e para perguntas abertas ("vale participar?"). */
export const SUMMARY_QUERY = "objeto itens lotes quantidade especificacao modalidade criterio julgamento sessao data horario prazo entrega local vigencia habilitacao atestado capacidade tecnica anvisa registro amostra garantia assistencia tecnica treinamento valor estimado pagamento penalidade exclusivo microempresa";

/** Peso dos termos da consulta: 1 para os escritos pelo usuário, 0,4 para sinônimos. */
export function queryWeights(query: string) {
  const weights = new Map<string, number>();
  for (const t of tokenize(query)) weights.set(t, 1);
  for (const t of Array.from(weights.keys())) {
    for (const s of SYNONYMS.get(t) ?? []) if (!weights.has(s)) weights.set(s, 0.4);
  }
  return weights;
}

/** Documentos centrais pesam mais; peças de tramitação interna pesam menos. */
export function documentWeight(name: string) {
  const n = normalizeText(name);
  if (/termo de referencia|\bedital\b|anexo i\b|especificac|projeto basico|estudo tecnico/.test(n) && !/publicac|aviso/.test(n)) return 1.2;
  if (/parecer|nota de pre|empenho|autorizac|mapa de apurac|publicac|aviso|despacho|portaria|dotac|cotac|pesquisa de preco/.test(n)) return 0.75;
  return 1;
}

/** BM25 dos trechos em relação à consulta, já multiplicado pelo peso do documento. */
export function rankChunks(chunks: EditalChunk[], query: string): ScoredChunk[] {
  const weights = queryWeights(query);
  if (!chunks.length) return [];
  const docs = chunks.map((c) => tokenize(c.content));
  const avg = docs.reduce((s, d) => s + d.length, 0) / docs.length || 1;
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) if (weights.has(t)) df.set(t, (df.get(t) ?? 0) + 1);
  const n = docs.length;
  const k1 = 1.2;
  const b = 0.75;
  return chunks.map((chunk, i) => {
    const tf = new Map<string, number>();
    for (const t of docs[i]) if (weights.has(t)) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    for (const [t, f] of tf) {
      const idf = Math.log(1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
      score += (weights.get(t) ?? 0) * idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * docs[i].length) / avg)));
    }
    return { ...chunk, score: score * documentWeight(chunk.document) };
  });
}

/** Documento principal: o maior arquivo cujo nome indica edital ou termo de referência. */
function mainDocumentId(chunks: EditalChunk[]) {
  const size = new Map<string, { name: string; chars: number }>();
  for (const c of chunks) {
    const entry = size.get(c.documentId) ?? { name: c.document, chars: 0 };
    entry.chars += c.content.length;
    size.set(c.documentId, entry);
  }
  const ranked = Array.from(size.entries()).sort((a, b) => documentWeight(b[1].name) - documentWeight(a[1].name) || b[1].chars - a[1].chars);
  return ranked[0]?.[0] ?? null;
}

/**
 * Escolhe os trechos até o limite de caracteres. Quando o edital inteiro cabe no limite, envia tudo.
 * Sempre inclui o início do documento principal (preâmbulo com objeto, modalidade e data da sessão).
 * Devolve os trechos na ordem original dos documentos, para o Claude ler o texto em sequência.
 */
export function selectChunks(chunks: EditalChunk[], query: string, maxChars: number, options: { leadChunks?: number } = {}) {
  const total = chunks.reduce((s, c) => s + c.content.length, 0);
  if (total <= maxChars) return { selected: chunks, total, complete: true, topScore: null as number | null };
  let ranked = rankChunks(chunks, query);
  let topScore = ranked.reduce((m, c) => Math.max(m, c.score), 0);
  // Pergunta sem termos encontrados (ex.: "vale a pena participar?"): usa os assuntos do resumo.
  if (topScore < 1) {
    ranked = rankChunks(chunks, `${query} ${SUMMARY_QUERY}`);
    topScore = ranked.reduce((m, c) => Math.max(m, c.score), 0);
  }
  const keep = new Set<number>();
  let used = 0;
  const add = (i: number) => {
    if (keep.has(i)) return true;
    if (used + chunks[i].content.length > maxChars) return false;
    keep.add(i);
    used += chunks[i].content.length;
    return true;
  };
  const main = mainDocumentId(chunks);
  const lead = options.leadChunks ?? 1;
  chunks.map((c, i) => ({ c, i })).filter(({ c }) => c.documentId === main).slice(0, lead).forEach(({ i }) => add(i));
  const order = ranked.map((c, i) => ({ score: c.score, i })).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  for (const { i } of order) {
    if (used >= maxChars * 0.97) break;
    add(i);
  }
  const selected = chunks.filter((_, i) => keep.has(i));
  return { selected, total, complete: false, topScore };
}

/**
 * Divide o texto de um trecho em blocos curtos (parágrafos de até ~400 caracteres). O bloco é a menor
 * unidade que o Claude pode citar; blocos curtos deixam a citação precisa e o destaque no documento certo.
 */
export function splitIntoBlocks(content: string, target = 400) {
  const lines = content.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const blocks: string[] = [];
  let current = "";
  for (const line of lines) {
    if (current && current.length + line.length + 1 > target) {
      blocks.push(current);
      current = "";
    }
    if (line.length > target * 2) {
      // Linha muito longa (texto sem quebras): corta em frases.
      const sentences = line.match(/[^.;:]+[.;:]?\s*/g) ?? [line];
      for (const s of sentences) {
        if (current && current.length + s.length > target) {
          blocks.push(current.trim());
          current = "";
        }
        current += s;
      }
      continue;
    }
    current = current ? `${current} ${line}` : line;
  }
  if (current.trim()) blocks.push(current.trim());
  return blocks;
}

/** Preços por milhão de tokens (US$), para a estimativa de custo de cada resposta. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-fable-5-2": { input: 8, output: 40 },
};

export type UsageLike = { input_tokens?: number | null; output_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null };

/** Custo estimado: entrada normal, gravação de cache a 1,25x, leitura de cache a 0,1x e saída. */
export function estimateCostUsd(model: string, usage: UsageLike) {
  const price = PRICES[model] ?? PRICES["claude-opus-5-5"];
  const input = (usage.input_tokens ?? 0) * price.input;
  const write = (usage.cache_creation_input_tokens ?? 0) * price.input * 1.25;
  const read = (usage.cache_read_input_tokens ?? 0) * price.input * 0.1;
  const output = (usage.output_tokens ?? 0) * price.output;
  return Math.round(((input + write + read + output) / 1_000_000) * 10000) / 10000;
}
