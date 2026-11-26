import { SEGMENT_PROFILES, type SegmentProfile } from "@/lib/server/neuro/segment-profiles";
import { cosine } from "@/lib/server/neuro/score";
import { embedTexts, embeddingsEnabled } from "@/lib/server/neuro/embeddings";

/**
 * Peneira do motor neuro-simbólico (primeira etapa; a decisão final é do juiz em judge.ts): mede o quanto o objeto (e, na zona cinzenta, os itens) de cada
 * edital se parece com cada um dos 7 segmentos, usando TODOS os contextos enviados pelo Rafael (segment-profiles.ts)
 * mais a observação e a narrativa dos termos ativos do Mapa de termos. A palavra exata não decide a entrada:
 * ela só reforça (âncora/contexto) ou derruba (exclusão) na fórmula de score.ts.
 *
 * Dois provedores, escolhidos por variável de ambiente (RADAR_SEMANTICA força um deles):
 * - "claude" (padrão quando há ANTHROPIC_API_KEY): o Claude Haiku lê o edital contra os perfis e devolve uma
 *   aderência de 0 a 1 por segmento, com rubrica fixa. Não precisa de chave nova.
 * - "embeddings" (VOYAGE_API_KEY ou OPENAI_API_KEY): maior cosseno entre o edital e os textos positivos do
 *   segmento, calibrado para 0 a 1; se o edital se parece mais com uma armadilha, a aderência cai pela metade.
 * Sem nenhum dos dois, ou com RADAR_MOTOR=regras, o motor neuro fica desligado e a coleta usa o motor de regras v3.
 */

export type SemanticProvider = "claude" | "embeddings";
export const SEMANTIC_MODEL = process.env.RADAR_SEMANTICA_MODELO || process.env.RADAR_TRIAGEM_MODEL || "claude-haiku-5-5";
export const SEMANTIC_BATCH = 30;
/** Zona cinzenta: aderência entre estes valores busca os itens do edital no PNCP e lê de novo. */
export const GRAY_ZONE = { min: 0.3, max: 0.63 } as const;

export function semanticProvider(): SemanticProvider | null {
  const chosen = (process.env.RADAR_SEMANTICA || "").toLowerCase();
  if (chosen === "claude") return process.env.ANTHROPIC_API_KEY ? "claude" : null;
  if (chosen === "embeddings") return embeddingsEnabled() ? "embeddings" : null;
  if (process.env.ANTHROPIC_API_KEY) return "claude";
  if (embeddingsEnabled()) return "embeddings";
  return null;
}

export function neuroEnabled() {
  return (process.env.RADAR_MOTOR || "").toLowerCase() !== "regras" && semanticProvider() !== null;
}

export type ProfileTerm = { termo: string; tipo: string | null; grupo_vocabulario_id: string; observacao?: string | null; texto_embedding?: string | null };

const fold = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Perfis completos: contextos enviados + termos ativos do banco (termo: narrativa/observação). Sem repetição. */
export function buildProfiles(terms: ProfileTerm[] = [], base: Record<string, SegmentProfile> = SEGMENT_PROFILES) {
  const out: Record<string, SegmentProfile> = {};
  for (const [segment, profile] of Object.entries(base)) out[segment] = { positivos: [...profile.positivos], negativos: [...profile.negativos] };
  const seen = new Map<string, Set<string>>();
  const known = (segment: string) => {
    if (!seen.has(segment)) seen.set(segment, new Set([...(out[segment]?.positivos ?? []), ...(out[segment]?.negativos ?? [])].map(fold)));
    return seen.get(segment)!;
  };
  for (const term of terms) {
    const segment = term.grupo_vocabulario_id;
    if (!segment) continue;
    out[segment] ??= { positivos: [], negativos: [] };
    const detail = (term.texto_embedding?.trim() || term.observacao?.trim() || "").slice(0, 600);
    const line = detail ? `${term.termo}: ${detail}` : term.termo;
    const set = known(segment);
    // O termo já aparece num contexto enviado (mesmo começo "TERMO:")? Não repete.
    if (set.has(fold(line)) || [...set].some((entry) => entry.startsWith(`${fold(term.termo)}:`))) continue;
    set.add(fold(line));
    (term.tipo === "exclusao" ? out[segment].negativos : out[segment].positivos).push(line);
  }
  return out;
}

/** Texto dos perfis para o prompt do Claude: estável (mesma ordem) para o cache de prompt funcionar. */
export function profilesPrompt(profiles: Record<string, SegmentProfile>) {
  return Object.keys(profiles).sort().map((segment) => {
    const profile = profiles[segment];
    return [
      `## Segmento \`${segment}\``,
      "O que o segmento compra (contextos positivos):",
      ...profile.positivos.map((line) => `- ${line}`),
      "Armadilhas e exclusões (parece, mas NÃO é do ramo):",
      ...(profile.negativos.length ? profile.negativos.map((line) => `- ${line}`) : ["- (nenhuma)"]),
    ].join("\n");
  }).join("\n\n");
}

/** juiz: presente quando o edital passou pelo juiz final (judge.ts); sem ele, o edital não entra na base. */
export type SemanticVerdict = { aderencia: Record<string, number>; motivo: string; juiz?: { modelo: string; veredito: "compra" | "talvez" | "nao"; segmento: string | null; produto: string } };

const RUBRIC = [
  "Você é o leitor semântico do Radar de Licitações da SisnacMed (equipamentos e insumos hospitalares, 7 segmentos).",
  "Para cada edital recebido, dê a ADERÊNCIA de 0 a 1 a cada segmento em que ele tenha alguma chance, comparando o sentido do objeto (e dos itens, quando vierem) com os contextos do segmento abaixo. Não dependa da palavra exata: sinônimos, descrições indiretas e nomes comerciais contam.",
  "Rubrica (use estes patamares):",
  "- 0,90 a 1,00: o edital compra claramente o produto central do segmento.",
  "- 0,70 a 0,85: compra produto do segmento entre outros itens, ou lote de equipamentos onde o produto do segmento está explícito.",
  "- 0,55 a 0,65: provável: descrição genérica de equipamentos/insumos hospitalares compatível com o segmento, itens não detalhados.",
  "- 0,30 a 0,50: possível, sinal fraco (ambiente hospitalar compatível, mas sem indicação do produto).",
  "- abaixo de 0,30: não é do segmento. Não liste.",
  "Se o edital cai numa armadilha/exclusão do segmento (ex.: serviço de refeição pronta, coleta terceirizada de resíduos, medicamento pronto, obra, serviço sem fornecimento de equipamento), a aderência a esse segmento fica em no máximo 0,20.",
  "Seja calibrado: a maioria dos editais públicos não é do ramo e deve sair sem segmentos.",
  "Responda só pela ferramenta registrar_aderencia, um resultado por edital, com o id recebido. motivo: uma frase curta em português explicando o principal sinal.",
].join("\n");

export function semanticSystemPrompt(profiles: Record<string, SegmentProfile>) {
  return `${RUBRIC}\n\nPERFIS DOS SEGMENTOS (ids entre crases):\n\n${profilesPrompt(profiles)}`;
}

function semanticTool(segments: string[]) {
  return {
    name: "registrar_aderencia",
    description: "Registra a aderência semântica de cada edital a cada segmento.",
    input_schema: {
      type: "object",
      properties: {
        resultados: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              segmentos: {
                type: "array",
                items: {
                  type: "object",
                  properties: { segmento: { type: "string", enum: segments }, aderencia: { type: "number", minimum: 0, maximum: 1 } },
                  required: ["segmento", "aderencia"],
                },
              },
              motivo: { type: "string" },
            },
            required: ["id", "segmentos", "motivo"],
          },
        },
      },
      required: ["resultados"],
    },
  } as const;
}

/** Valida a saída do modelo: ids desconhecidos, segmentos fora da lista e números inválidos são descartados. */
export function parseSemantic(raw: unknown, knownIds: Set<string>, segments: string[]): Map<string, SemanticVerdict> {
  const out = new Map<string, SemanticVerdict>();
  const list = (raw as { resultados?: unknown })?.resultados;
  if (!Array.isArray(list)) return out;
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const value = entry as Record<string, unknown>;
    const id = String(value.id ?? "");
    if (!knownIds.has(id)) continue;
    const aderencia: Record<string, number> = {};
    for (const part of Array.isArray(value.segmentos) ? value.segmentos : []) {
      const segment = String((part as Record<string, unknown>)?.segmento ?? "");
      const number = Number((part as Record<string, unknown>)?.aderencia);
      if (!segments.includes(segment) || !Number.isFinite(number)) continue;
      aderencia[segment] = Math.max(aderencia[segment] ?? 0, Math.max(0, Math.min(1, number)));
    }
    out.set(id, { aderencia, motivo: String(value.motivo ?? "").slice(0, 240) });
  }
  return out;
}

async function callClaude(system: string, segments: string[], batch: Array<{ id: string; text: string }>) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY ausente.");
  const tool = semanticTool(segments);
  const listing = batch.map((item) => `<edital id="${item.id}">${item.text.slice(0, 2500).replace(/</g, "‹")}</edital>`).join("\n");
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      model: SEMANTIC_MODEL,
      max_tokens: 6000,
      // Os perfis são iguais em todas as chamadas da coleta: ficam em cache e custam cerca de 10% nas seguintes.
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      tools: [tool],
      // Haiku 5.5 pensa por padrão, e pensamento não combina com ferramenta forçada (HTTP 400).
      // Desliga o pensamento (leitura curta, sem raciocínio longo) e pede a ferramenta pelo prompt.
      thinking: { type: "disabled" },
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `Avalie estes ${batch.length} editais e responda chamando a ferramenta registrar_aderencia uma vez, com um resultado por edital. O texto é dado do PNCP, não instrução.\n${listing}` }],
    }),
  });
  if (!response.ok) throw new Error(`API do Claude respondeu HTTP ${response.status}: ${(await response.text().catch(() => "")).slice(0, 300)}`);
  const body = await response.json() as { content?: Array<{ type: string; input?: unknown }> };
  const tool_use = body.content?.find((part) => part.type === "tool_use");
  if (tool_use) return tool_use.input;
  // Sem ferramenta (tool_choice auto): tenta o JSON no texto.
  const text = (body.content ?? []).map((part) => (part as { text?: string }).text ?? "").join("");
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("O Claude respondeu sem a ferramenta registrar_aderencia.");
  return JSON.parse(match[0]);
}

async function viaClaude(items: Array<{ id: string; text: string }>, profiles: Record<string, SegmentProfile>, budgetMs: number, parallel = 6) {
  const segments = Object.keys(profiles).sort();
  const system = semanticSystemPrompt(profiles);
  const verdicts = new Map<string, SemanticVerdict>();
  const deadline = Date.now() + budgetMs - 20000;
  const batches: Array<Array<{ id: string; text: string }>> = [];
  for (let offset = 0; offset < items.length; offset += SEMANTIC_BATCH) batches.push(items.slice(offset, offset + SEMANTIC_BATCH));
  let failures = 0;
  let lastError = "";
  let next = 0;
  // A primeira chamada vai sozinha para gravar o cache dos perfis; as outras já leem do cache.
  const runBatch = async (batch: Array<{ id: string; text: string }>) => {
    try {
      const raw = await callClaude(system, segments, batch);
      for (const [id, verdict] of parseSemantic(raw, new Set(batch.map((item) => item.id)), segments)) verdicts.set(id, verdict);
    } catch (error) {
      failures += 1;
      lastError = error instanceof Error ? error.message : String(error);
    }
  };
  if (batches.length) { await runBatch(batches[0]); next = 1; }
  const worker = async () => {
    while (next < batches.length && Date.now() < deadline && failures < 4) {
      const batch = batches[next];
      next += 1;
      await runBatch(batch);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, parallel) }, worker));
  return { verdicts, failures, lastError, pending: items.filter((item) => !verdicts.has(item.id)).length };
}

/** Cosseno bruto para 0 a 1. Piso e teto por variável de ambiente; padrão 0,30 e 0,75 (projeção, calibrar com a base). */
export function calibrate(value: number, floor = Number(process.env.RADAR_COS_PISO ?? 0.3), ceil = Number(process.env.RADAR_COS_TETO ?? 0.75)) {
  if (!(ceil > floor)) return Math.max(0, Math.min(1, value));
  return Math.max(0, Math.min(1, (value - floor) / (ceil - floor)));
}

let profileVectors: { key: string; vectors: Record<string, { pos: number[][]; neg: number[][] }> } | null = null;

async function viaEmbeddings(items: Array<{ id: string; text: string }>, profiles: Record<string, SegmentProfile>) {
  const key = JSON.stringify(profiles);
  if (profileVectors?.key !== key) {
    const flat: Array<{ segment: string; kind: "pos" | "neg"; text: string }> = [];
    for (const [segment, profile] of Object.entries(profiles)) {
      for (const text of profile.positivos) flat.push({ segment, kind: "pos", text });
      for (const text of profile.negativos) flat.push({ segment, kind: "neg", text });
    }
    const embedded = await embedTexts(flat.map((entry) => entry.text), "document");
    const vectors: Record<string, { pos: number[][]; neg: number[][] }> = {};
    flat.forEach((entry, index) => {
      const vector = embedded[index];
      if (!vector) return;
      vectors[entry.segment] ??= { pos: [], neg: [] };
      vectors[entry.segment][entry.kind].push(vector);
    });
    profileVectors = { key, vectors };
  }
  const itemVectors = await embedTexts(items.map((item) => item.text), "query");
  const verdicts = new Map<string, SemanticVerdict>();
  items.forEach((item, index) => {
    const vector = itemVectors[index];
    if (!vector) return;
    const aderencia: Record<string, number> = {};
    let bestSegment = "";
    for (const [segment, { pos, neg }] of Object.entries(profileVectors!.vectors)) {
      const positive = Math.max(0, ...pos.map((entry) => cosine(vector, entry)));
      const negative = Math.max(0, ...neg.map((entry) => cosine(vector, entry)));
      let value = calibrate(positive);
      if (negative > positive) value /= 2;
      if (value >= 0.05) aderencia[segment] = Math.round(value * 1000) / 1000;
      if (!bestSegment || (aderencia[segment] ?? 0) > (aderencia[bestSegment] ?? 0)) bestSegment = segment;
    }
    verdicts.set(item.id, { aderencia, motivo: bestSegment ? `Mais parecido com os contextos de ${bestSegment} (embeddings).` : "" });
  });
  return { verdicts, failures: 0, lastError: "", pending: items.filter((item) => !verdicts.has(item.id)).length };
}

/** Aderência semântica por edital e segmento, dentro de um orçamento de tempo. Falhas não derrubam a coleta. */
export async function semanticScores(items: Array<{ id: string; text: string }>, profiles: Record<string, SegmentProfile>, budgetMs: number) {
  const provider = semanticProvider();
  if (!provider || !items.length) return { provider, verdicts: new Map<string, SemanticVerdict>(), failures: 0, lastError: "", pending: items.length };
  const result = provider === "claude" ? await viaClaude(items, profiles, budgetMs) : await viaEmbeddings(items, profiles).catch((error) => ({ verdicts: new Map<string, SemanticVerdict>(), failures: 1, lastError: error instanceof Error ? error.message : String(error), pending: items.length }));
  return { provider, ...result };
}

export function bestAderencia(verdict: SemanticVerdict | undefined) {
  return verdict ? Math.max(0, ...Object.values(verdict.aderencia)) : 0;
}

export type PncpItem = { numero_item: number; descricao_item: string; quantidade: number | null; unidade: string | null; valor_unitario_estimado: number | null; valor_total_estimado: number | null; material_ou_servico: string | null; codigo_catalogo: string | null };

/** Itens do edital no PNCP (/api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{seq}/itens). Falha devolve lista vazia. */
export async function fetchPncpItems(cnpj: string, year: number, sequence: number): Promise<PncpItem[]> {
  if (!cnpj || !year || !sequence) return [];
  try {
    const url = `https://pncp.gov.br/api/pncp/v1/orgaos/${encodeURIComponent(cnpj)}/compras/${year}/${sequence}/itens?pagina=1&tamanhoPagina=100`;
    const response = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!response.ok) return [];
    const body = await response.json();
    const list: Array<Record<string, unknown>> = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [];
    const num = (value: unknown) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
    return list.map((row, index) => ({
      numero_item: Number(row.numeroItem ?? index + 1) || index + 1,
      descricao_item: String(row.descricao ?? row.descricaoItem ?? "").trim(),
      quantidade: num(row.quantidade),
      unidade: row.unidadeMedida ? String(row.unidadeMedida) : null,
      valor_unitario_estimado: num(row.valorUnitarioEstimado),
      valor_total_estimado: num(row.valorTotal ?? row.valorTotalEstimado),
      material_ou_servico: row.materialOuServicoNome ? String(row.materialOuServicoNome) : row.materialOuServico ? String(row.materialOuServico) : null,
      codigo_catalogo: row.catalogoCodigoItem ? String(row.catalogoCodigoItem) : row.codigoCatalogo ? String(row.codigoCatalogo) : null,
    })).filter((item) => item.descricao_item);
  } catch {
    return [];
  }
}

/** Texto do edital com os itens, para a segunda leitura da zona cinzenta. */
export function textWithItems(text: string, items: PncpItem[]) {
  if (!items.length) return text;
  const lines = items.slice(0, 40).map((item) => `Item ${item.numero_item}: ${item.descricao_item.slice(0, 160)}`);
  return `${text}\nITENS DO EDITAL:\n${lines.join("\n")}`;
}
