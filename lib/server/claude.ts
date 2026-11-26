import Anthropic from "@anthropic-ai/sdk";
import type { BetaContentBlockParam, BetaMessageParam, BetaRequestDocumentBlock, BetaTextBlockParam } from "@anthropic-ai/sdk/resources/beta/messages";
import type { DatabaseClient } from "@/lib/server/supabase";
import { estimateCostUsd, selectChunks, splitIntoBlocks, type EditalChunk } from "@/lib/server/edital-retrieval";
import { processOpportunityDocuments } from "@/lib/server/documents";

// Modelo da leitura de editais: o mais capaz disponível na API (Claude Fable 5.2). Pode ser trocado sem novo
// deploy de código definindo CLAUDE_MODEL na Vercel. Se a conta não tiver acesso a ele, a pergunta é refeita
// uma vez com o modelo reserva (CLAUDE_MODEL_RESERVA, padrão Claude Opus 5.5).
export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-fable-5-2";
const CLAUDE_FALLBACK_MODEL = process.env.CLAUDE_MODEL_RESERVA || "claude-opus-5-5";

/** Limite de texto do edital enviado por pergunta (cerca de 20 mil tokens) e por resumo (cerca de 40 mil). */
const MAX_CHARS_QUESTION = Number(process.env.CLAUDE_MAX_CHARS_PERGUNTA || 70_000);
const MAX_CHARS_SUMMARY = Number(process.env.CLAUDE_MAX_CHARS_RESUMO || 140_000);
/** PDF só com imagem (digitalizado) não tem texto extraído e segue como PDF, com estes limites. */
const MAX_SCANNED_PAGES = 60;
const MAX_SCANNED_BYTES = 15 * 1024 * 1024;
/** Limite diário de gasto com a API do Claude, em dólares. 0 desliga o limite. */
const DAILY_LIMIT_USD = Number(process.env.CLAUDE_LIMITE_DIARIO_USD ?? 10);

export function hasClaudeConfig() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

export function getClaudeClient() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Configure ANTHROPIC_API_KEY no ambiente do projeto.");
  return new Anthropic({ apiKey, maxRetries: 2 });
}

export type EditalCitation = { document: string; page: number | null; endPage: number | null; excerpt: string };
export type EditalUsage = { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number };
export type EditalAnswer = { answer: string; citations: EditalCitation[]; documents: number; omitted: string[]; coverage: string | null; usage: EditalUsage | null };
export type EditalMode = "pergunta" | "resumo";
/** Troca anterior da conversa sobre o mesmo edital, para perguntas de acompanhamento. */
export type EditalTurn = { question: string; answer: string };

export class DailyLimitError extends Error {}

const SYSTEM_PROMPT = [
  "Você analisa editais de licitações públicas brasileiras para a equipe comercial da SisnacMed.",
  "O usuário pode fazer qualquer pergunta, tirar dúvidas ou pedir sugestões sobre o edital (por exemplo: o que é exigido, como montar a proposta, quais riscos observar, se vale participar).",
  "Os documentos anexados são trechos do edital e de seus anexos selecionados para a pergunta; cada trecho começa com a página de origem entre colchetes.",
  "Regras de precisão:",
  "- Fatos sobre o edital (requisitos, prazos, datas, valores, quantidades, itens, documentos exigidos) vêm exclusivamente dos trechos anexados. Não complete com conhecimento geral de licitações nem com o que costuma aparecer em outros editais.",
  "- Cite o trecho de origem de cada afirmação factual.",
  "- Se a informação não estiver nos trechos, responda que ela não foi encontrada nos trechos lidos do edital e, quando fizer sentido, diga em qual parte do edital ela costuma estar (por exemplo, o termo de referência) para a equipe conferir. Nunca invente.",
  "- Se os trechos trouxerem informações conflitantes (por exemplo, edital e minuta com prazos diferentes, ou uma retificação), mostre as duas e indique o documento de cada uma.",
  "- Copie números, datas e prazos exatamente como estão escritos.",
  "Em pedidos de sugestão ou opinião, recomende com base nos trechos e separe o que está escrito no edital do que é recomendação sua.",
  "Responda em português do Brasil, em linguagem direta, sem jargão e sem emojis. Seja objetivo: responda primeiro a pergunta e depois dê o detalhe necessário.",
  "Escreva em texto simples, sem Markdown: nada de asteriscos, cerquilhas ou tabelas. Use listas com hífen quando ajudar a leitura.",
].join("\n");

const SUMMARY_REQUEST = [
  "Faça um resumo executivo deste edital para decidir se vale participar.",
  "Organize em tópicos curtos, nesta ordem, e escreva \"não encontrado nos trechos lidos\" quando o edital não trouxer a informação:",
  "1) Objeto e itens ou lotes principais, com quantidades;",
  "2) Modalidade, critério de julgamento e data/hora da sessão;",
  "3) Prazo e local de entrega, vigência do contrato;",
  "4) Exigências de habilitação técnica e documentos específicos (registro na Anvisa, atestados, certificações);",
  "5) Amostra, prova de conceito, garantia, assistência técnica ou treinamento exigidos;",
  "6) Valor estimado, se informado;",
  "7) Pontos de atenção e riscos para a proposta.",
].join(" ");

type DocRow = { id: string; documento_nome: string; storage_path: string | null; mime_type: string | null; paginas: number | null };

async function loadDocuments(db: DatabaseClient, licitacaoId: string) {
  const { data, error } = await db
    .from("edital_documentos")
    .select("id,documento_nome,storage_path,mime_type,paginas")
    .eq("licitacao_id", licitacaoId)
    .eq("status_processamento", "concluido")
    .order("documento_nome", { ascending: true });
  if (error) throw new Error("Não foi possível listar os anexos lidos.");
  return (data ?? []) as DocRow[];
}

async function loadChunks(db: DatabaseClient, licitacaoId: string, docs: DocRow[]) {
  const names = new Map(docs.map((d) => [d.id, d.documento_nome]));
  const chunks: EditalChunk[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("edital_chunks")
      .select("documento_id,documento_nome,pagina,chunk_index,conteudo")
      .eq("licitacao_id", licitacaoId)
      .order("documento_nome", { ascending: true })
      .order("chunk_index", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error("Não foi possível carregar o texto extraído do edital.");
    for (const row of data ?? []) {
      if (!row.documento_id || !names.has(row.documento_id)) continue;
      chunks.push({ documentId: row.documento_id, document: names.get(row.documento_id) ?? row.documento_nome, page: row.pagina, index: row.chunk_index, content: String(row.conteudo ?? "") });
    }
    if (!data || data.length < 1000) break;
  }
  return chunks;
}

/** Um bloco "document" por arquivo, com os trechos escolhidos divididos em blocos curtos e citáveis. */
function buildTextDocuments(selected: EditalChunk[]) {
  const byDoc = new Map<string, EditalChunk[]>();
  for (const c of selected) byDoc.set(c.documentId, [...(byDoc.get(c.documentId) ?? []), c]);
  const documents: BetaRequestDocumentBlock[] = [];
  const pageMaps: Array<Array<number | null>> = [];
  for (const chunks of byDoc.values()) {
    const content: BetaTextBlockParam[] = [];
    const pages: Array<number | null> = [];
    let lastIndex: number | null = null;
    for (const chunk of chunks) {
      const gap = lastIndex !== null && chunk.index !== lastIndex + 1;
      splitIntoBlocks(chunk.content).forEach((text, i) => {
        const prefix = i === 0 ? `${gap ? "[…] " : ""}[página ${chunk.page ?? "?"}] ` : "";
        content.push({ type: "text", text: `${prefix}${text}` });
        pages.push(chunk.page);
      });
      lastIndex = chunk.index;
    }
    if (!content.length) continue;
    documents.push({ type: "document", title: chunks[0].document.slice(0, 240), citations: { enabled: true }, source: { type: "content", content } });
    pageMaps.push(pages);
  }
  return { documents, pageMaps };
}

/** PDF digitalizado (sem texto extraído): segue como PDF para o Claude ler as páginas como imagem. */
async function buildScannedDocuments(db: DatabaseClient, docs: DocRow[], omitted: string[]) {
  const blocks: BetaRequestDocumentBlock[] = [];
  let bytes = 0;
  for (const doc of docs) {
    if (!doc.storage_path || !(doc.mime_type === "application/pdf" || doc.storage_path.endsWith(".pdf"))) continue;
    if ((doc.paginas ?? 0) > MAX_SCANNED_PAGES) {
      omitted.push(`${doc.documento_nome} (digitalizado, com mais de ${MAX_SCANNED_PAGES} páginas)`);
      continue;
    }
    const { data: file, error } = await db.storage.from("licitacoes").download(doc.storage_path);
    if (error || !file) {
      omitted.push(`${doc.documento_nome} (não foi possível abrir o arquivo salvo)`);
      continue;
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    if (bytes + buffer.byteLength > MAX_SCANNED_BYTES) {
      omitted.push(`${doc.documento_nome} (limite de tamanho por consulta)`);
      continue;
    }
    bytes += buffer.byteLength;
    blocks.push({ type: "document", title: doc.documento_nome.slice(0, 240), citations: { enabled: true }, source: { type: "base64", media_type: "application/pdf", data: buffer.toString("base64") } });
  }
  // Documento digitalizado é igual em todas as perguntas: fica em cache por 1 hora.
  if (blocks.length) blocks[blocks.length - 1].cache_control = { type: "ephemeral", ttl: "1h" };
  return blocks;
}

/** Gasto do dia (UTC) registrado em edital_perguntas. Sem a tabela, devolve null e não bloqueia. */
async function spentToday(db: DatabaseClient) {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const { data, error } = await db.from("edital_perguntas").select("custo_usd").gte("created_at", since.toISOString()).limit(5000);
  if (error) return null;
  return (data ?? []).reduce((sum, row) => sum + Number(row.custo_usd ?? 0), 0);
}

async function logQuestion(db: DatabaseClient, row: Record<string, unknown>) {
  console.info("[edital-pergunta]", JSON.stringify(row));
  const { error } = await db.from("edital_perguntas").insert(row);
  if (error) console.warn("[edital-pergunta] registro não gravado:", error.message);
}

export async function askEdital(db: DatabaseClient, licitacaoId: string, mode: EditalMode, question: string, context: { edital?: string | null; orgao?: string | null }, history: EditalTurn[] = []): Promise<EditalAnswer> {
  const started = Date.now();
  let docs = await loadDocuments(db, licitacaoId);
  const empty: EditalAnswer = { answer: "", citations: [], documents: 0, omitted: [], coverage: null, usage: null };
  // Nenhum anexo lido ainda: baixa e lê os anexos do PNCP agora, sem exigir clique em "Ler anexos".
  if (!docs.length) {
    let failure = "";
    try {
      await processOpportunityDocuments(licitacaoId);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    docs = await loadDocuments(db, licitacaoId);
    if (!docs.length) {
      const { data: tried } = await db.from("edital_documentos").select("documento_nome,status_processamento,mensagem_erro").eq("licitacao_id", licitacaoId);
      const reasons = (tried ?? []).filter((d) => d.mensagem_erro).map((d) => `${d.documento_nome}: ${d.mensagem_erro}`);
      const why = failure || reasons.join("; ") || "o PNCP não listou anexos para esta licitação";
      return { ...empty, answer: `Não consegui ler o edital desta licitação no PNCP (${why.slice(0, 400)}). Envie o PDF do edital pelo botão de envio nesta página e faça a pergunta de novo.` };
    }
  }

  if (DAILY_LIMIT_USD > 0) {
    const spent = await spentToday(db);
    if (spent !== null && spent >= DAILY_LIMIT_USD) throw new DailyLimitError(`O limite diário de US$ ${DAILY_LIMIT_USD.toFixed(2)} para perguntas ao Claude foi atingido. O limite volta amanhã ou pode ser ajustado em CLAUDE_LIMITE_DIARIO_USD na Vercel.`);
  }

  const chunks = await loadChunks(db, licitacaoId, docs);
  const withText = new Set(chunks.map((c) => c.documentId));
  const omitted: string[] = [];
  const scanned = await buildScannedDocuments(db, docs.filter((d) => !withText.has(d.id)), omitted);

  // Consulta da busca: a pergunta atual mais a anterior, para perguntas de acompanhamento ("e o prazo disso?").
  const previous = history.length ? history[history.length - 1].question : "";
  const query = mode === "resumo" ? "" : `${question} ${previous}`;
  const selection = selectChunks(chunks, mode === "resumo" ? SUMMARY_REQUEST : query, mode === "resumo" ? MAX_CHARS_SUMMARY : MAX_CHARS_QUESTION, { leadChunks: mode === "resumo" ? 3 : 1 });
  const { documents: textDocs, pageMaps } = buildTextDocuments(selection.selected);
  const documents = [...textDocs, ...scanned];
  if (!documents.length) return { ...empty, omitted, answer: "Os anexos deste edital não puderam ser lidos. Envie o PDF do edital pelo Radar e faça a pergunta de novo." };

  const header = `Edital ${context.edital ?? "sem número"}${context.orgao ? `, ${context.orgao}` : ""}.`;
  const coverageNote = selection.complete
    ? "Os trechos anexados contêm o texto completo dos documentos lidos."
    : `Os trechos anexados são as partes do edital mais relacionadas à pergunta (${selection.selected.length} de ${chunks.length} trechos). Partes não anexadas podem conter a informação: nesse caso, diga que ela não apareceu nos trechos lidos.`;
  const current = mode === "resumo" ? SUMMARY_REQUEST : question;

  // Histórico curto: só o texto das 3 últimas trocas, sem os documentos de perguntas anteriores.
  const messages: BetaMessageParam[] = [];
  for (const turn of history.slice(-3)) {
    messages.push({ role: "user", content: turn.question });
    messages.push({ role: "assistant", content: turn.answer.slice(0, 3000) });
  }
  const content: BetaContentBlockParam[] = [...documents, { type: "text", text: `${header}\n${coverageNote}\n\nPergunta: ${current}` }];
  messages.push({ role: "user", content });

  const client = getClaudeClient();
  const run = (model: string) => client.beta.messages.stream({
    model,
    max_tokens: mode === "resumo" ? 32000 : 16000,
    system: SYSTEM_PROMPT,
    output_config: { effort: "high" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages,
  }).finalMessage();
  let message;
  try {
    message = await run(CLAUDE_MODEL);
  } catch (error) {
    // Modelo indisponível para a conta (sem acesso, nome inválido ou exigência de retenção): usa o reserva.
    const unavailable = error instanceof Anthropic.NotFoundError || error instanceof Anthropic.PermissionDeniedError || error instanceof Anthropic.BadRequestError;
    if (!unavailable || CLAUDE_FALLBACK_MODEL === CLAUDE_MODEL) throw error;
    console.warn(`[edital-pergunta] ${CLAUDE_MODEL} indisponível (${error instanceof Error ? error.message.slice(0, 200) : "erro"}); usando ${CLAUDE_FALLBACK_MODEL}.`);
    message = await run(CLAUDE_FALLBACK_MODEL);
  }
  if (message.stop_reason === "refusal") throw new Error("o modelo recusou a pergunta. Reformule e tente de novo.");

  let answer = "";
  const citations: EditalCitation[] = [];
  const seen = new Set<string>();
  const titleIndex = new Map(documents.map((d, i) => [i, d.title ?? "Documento"]));
  for (const block of message.content) {
    if (block.type !== "text") continue;
    answer += block.text;
    for (const citation of block.citations ?? []) {
      let item: EditalCitation | null = null;
      if (citation.type === "content_block_location") {
        const pages = pageMaps[citation.document_index] ?? [];
        const first = pages[citation.start_block_index] ?? null;
        const last = pages[Math.max(citation.start_block_index, citation.end_block_index - 1)] ?? null;
        item = { document: citation.document_title ?? titleIndex.get(citation.document_index) ?? "Documento", page: first, endPage: last !== null && first !== null && last > first ? last : null, excerpt: citation.cited_text.replace(/^(\[…\]\s*)?\[página [^\]]*\]\s*/, "").trim() };
      } else if (citation.type === "page_location") {
        item = { document: citation.document_title ?? "Documento", page: citation.start_page_number, endPage: citation.end_page_number > citation.start_page_number + 1 ? citation.end_page_number - 1 : null, excerpt: citation.cited_text.trim() };
      } else if (citation.type === "char_location") {
        item = { document: citation.document_title ?? "Documento", page: null, endPage: null, excerpt: citation.cited_text.trim() };
      }
      if (!item || !item.excerpt) continue;
      const key = `${item.document}|${item.page}|${item.excerpt.slice(0, 80)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      citations.push({ ...item, excerpt: item.excerpt.slice(0, 600) });
    }
  }
  // A tela mostra texto simples: remove negrito e títulos em Markdown que o modelo às vezes usa.
  answer = answer.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/^#{1,6}\s+/gm, "");
  if (message.stop_reason === "max_tokens") answer += "\n\n(Resposta interrompida pelo limite de tamanho. Faça uma pergunta mais específica.)";

  const servedBy = message.model || CLAUDE_MODEL;
  const usage: EditalUsage = {
    model: servedBy,
    inputTokens: message.usage.input_tokens ?? 0,
    outputTokens: message.usage.output_tokens ?? 0,
    cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
    costUsd: estimateCostUsd(servedBy, message.usage),
  };
  await logQuestion(db, {
    licitacao_id: licitacaoId,
    modo: mode,
    pergunta: current.slice(0, 2000),
    modelo: servedBy,
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    cache_read_tokens: usage.cacheReadTokens,
    cache_write_tokens: usage.cacheWriteTokens,
    custo_usd: usage.costUsd,
    trechos_enviados: selection.selected.length,
    trechos_total: chunks.length,
    duracao_ms: Date.now() - started,
  });

  const coverage = selection.complete ? null : `Lidos ${selection.selected.length} de ${chunks.length} trechos do edital, escolhidos pelo assunto da pergunta.`;
  return { answer: answer.trim(), citations: citations.slice(0, 12), documents: documents.length, omitted, coverage, usage };
}
