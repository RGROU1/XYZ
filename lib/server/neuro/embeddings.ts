/**
 * Embeddings de 1024 dimensões (pgvector) para termos, itens e trechos de edital.
 * A API do Claude não gera embeddings, então o provedor é externo e trocável por variável de ambiente:
 *   EMBEDDINGS_PROVIDER=voyage  → VOYAGE_API_KEY,  modelo EMBEDDINGS_MODEL (padrão voyage-3.5-lite)
 *   EMBEDDINGS_PROVIDER=openai  → OPENAI_API_KEY,  modelo EMBEDDINGS_MODEL (padrão text-embedding-3-small, dimensions=1024)
 * Sem chave, embeddingsEnabled() é falso: a nota semântica fica 0 e o motor usa só âncora e contexto.
 */

export const EMBEDDING_DIMENSIONS = 1024;
type Provider = "voyage" | "openai";
type Purpose = "document" | "query";

function provider(): Provider | null {
  const chosen = (process.env.EMBEDDINGS_PROVIDER || "").toLowerCase();
  if (chosen === "voyage" && process.env.VOYAGE_API_KEY) return "voyage";
  if (chosen === "openai" && process.env.OPENAI_API_KEY) return "openai";
  if (!chosen && process.env.VOYAGE_API_KEY) return "voyage";
  if (!chosen && process.env.OPENAI_API_KEY) return "openai";
  return null;
}

export function embeddingsEnabled() {
  return provider() !== null;
}

export function embeddingModel() {
  const current = provider();
  return process.env.EMBEDDINGS_MODEL || (current === "openai" ? "text-embedding-3-small" : "voyage-3.5-lite");
}

async function post(url: string, key: string, body: unknown) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (response.status === 429 || response.status >= 500) { await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1))); continue; }
    if (!response.ok) throw new Error(`Provedor de embeddings respondeu HTTP ${response.status}.`);
    return response.json() as Promise<{ data: Array<{ embedding: number[]; index: number }> }>;
  }
  throw new Error("Provedor de embeddings indisponível depois de 3 tentativas.");
}

/** Gera embeddings em lotes de até 96 textos. Textos vazios recebem vetor nulo. */
export async function embedTexts(texts: string[], purpose: Purpose = "document"): Promise<Array<number[] | null>> {
  const current = provider();
  if (!current) throw new Error("Configure VOYAGE_API_KEY ou OPENAI_API_KEY para gerar embeddings.");
  const out: Array<number[] | null> = texts.map(() => null);
  const indexed = texts.map((text, index) => ({ text: text.trim().slice(0, 8000), index })).filter((entry) => entry.text);
  for (let offset = 0; offset < indexed.length; offset += 96) {
    const batch = indexed.slice(offset, offset + 96);
    const input = batch.map((entry) => entry.text);
    const body = current === "voyage"
      ? await post("https://api.voyageai.com/v1/embeddings", process.env.VOYAGE_API_KEY!, { model: embeddingModel(), input, input_type: purpose, output_dimension: EMBEDDING_DIMENSIONS })
      : await post("https://api.openai.com/v1/embeddings", process.env.OPENAI_API_KEY!, { model: embeddingModel(), input, dimensions: EMBEDDING_DIMENSIONS });
    for (const row of body.data) {
      const target = batch[row.index];
      if (target && row.embedding?.length === EMBEDDING_DIMENSIONS) out[target.index] = row.embedding;
    }
  }
  return out;
}

/** pgvector recebe o vetor como texto "[0.1,0.2,...]". */
export function toPgVector(vector: number[]) {
  return `[${vector.map((value) => Number(value.toFixed(6))).join(",")}]`;
}

/** Narrativa do termo para o embedding: texto_embedding quando existe; senão termo + observação. */
export function termNarrative(term: { termo: string; observacao?: string | null; texto_embedding?: string | null }) {
  return (term.texto_embedding?.trim() || [term.termo, term.observacao].filter(Boolean).join(". ")).slice(0, 2000);
}
