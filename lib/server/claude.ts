import Anthropic from "@anthropic-ai/sdk";
import type { DocumentBlockParam, MessageParam, TextBlockParam } from "@anthropic-ai/sdk/resources/messages";
import mammoth from "mammoth";
import type { DatabaseClient } from "@/lib/server/supabase";

// Modelo padrão da leitura de editais. Pode ser trocado sem novo deploy de código
// definindo CLAUDE_MODEL na Vercel.
export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";

// Limite do corpo da requisição na API é 32 MB; o base64 aumenta o PDF em cerca de 1/3.
const MAX_REQUEST_FILE_BYTES = 22 * 1024 * 1024;
const MAX_DOCUMENTS = 10;

export function hasClaudeConfig() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

export function getClaudeClient() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Configure ANTHROPIC_API_KEY no ambiente do projeto.");
  return new Anthropic({ apiKey, maxRetries: 2 });
}

export type EditalCitation = { document: string; page: number | null; endPage: number | null; excerpt: string };
export type EditalAnswer = { answer: string; citations: EditalCitation[]; documents: number; omitted: string[] };
export type EditalMode = "pergunta" | "resumo";
/** Troca anterior da conversa sobre o mesmo edital, para perguntas de acompanhamento. */
export type EditalTurn = { question: string; answer: string };

type StoredDocument = { id: string; documento_nome: string; storage_path: string | null; mime_type: string | null };

const SYSTEM_PROMPT = [
  "Você analisa editais de licitações públicas brasileiras para a equipe comercial da SisnacMed.",
  "O usuário pode fazer qualquer pergunta, tirar dúvidas ou pedir sugestões sobre o edital (por exemplo: o que é exigido, como montar a proposta, quais riscos observar, se vale participar).",
  "Fatos sobre o edital vêm exclusivamente dos documentos anexados: não suponha requisitos, prazos, valores, quantidades ou páginas.",
  "Quando a informação não estiver nos documentos, diga claramente que não foi encontrada nos anexos lidos.",
  "Cite o trecho de origem de cada afirmação factual.",
  "Em pedidos de sugestão ou opinião, recomende com base no que os documentos dizem e deixe explícito o que é recomendação e o que está escrito no edital.",
  "Responda em português do Brasil, em linguagem direta, sem jargão e sem emojis.",
  "Escreva em texto simples, sem Markdown: nada de asteriscos, cerquilhas ou tabelas. Use listas com hífen quando ajudar a leitura.",
].join(" ");

const SUMMARY_REQUEST = [
  "Faça um resumo executivo deste edital para decidir se vale participar.",
  "Organize em tópicos curtos, nesta ordem, e omita o tópico se o edital não trouxer a informação:",
  "1) Objeto e itens ou lotes principais, com quantidades;",
  "2) Modalidade, critério de julgamento e data/hora da sessão;",
  "3) Prazo e local de entrega, vigência do contrato;",
  "4) Exigências de habilitação técnica e documentos específicos (registro na Anvisa, atestados, certificações);",
  "5) Amostra, prova de conceito, garantia, assistência técnica ou treinamento exigidos;",
  "6) Valor estimado, se informado;",
  "7) Pontos de atenção e riscos para a proposta.",
].join(" ");

function extensionOf(row: StoredDocument) {
  if (row.mime_type === "application/pdf" || row.storage_path?.endsWith(".pdf")) return "pdf" as const;
  return "docx" as const;
}

async function loadDocumentBlocks(db: DatabaseClient, licitacaoId: string) {
  const { data, error } = await db
    .from("edital_documentos")
    .select("id,documento_nome,storage_path,mime_type")
    .eq("licitacao_id", licitacaoId)
    .eq("status_processamento", "concluido")
    .not("storage_path", "is", null)
    .order("documento_nome", { ascending: true });
  if (error) throw new Error("Não foi possível listar os anexos lidos.");
  const rows = ((data ?? []) as StoredDocument[]).slice(0, MAX_DOCUMENTS);

  const blocks: DocumentBlockParam[] = [];
  const omitted: string[] = [];
  let totalBytes = 0;
  for (const row of rows) {
    const { data: file, error: downloadError } = await db.storage.from("licitacoes").download(String(row.storage_path));
    if (downloadError || !file) {
      omitted.push(`${row.documento_nome} (não foi possível abrir o arquivo salvo)`);
      continue;
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const title = row.documento_nome.slice(0, 240);
    if (extensionOf(row) === "pdf") {
      if (totalBytes + buffer.byteLength > MAX_REQUEST_FILE_BYTES) {
        omitted.push(`${row.documento_nome} (limite de tamanho por consulta)`);
        continue;
      }
      totalBytes += buffer.byteLength;
      blocks.push({ type: "document", title, citations: { enabled: true }, source: { type: "base64", media_type: "application/pdf", data: buffer.toString("base64") } });
    } else {
      const text = String((await mammoth.extractRawText({ buffer })).value || "").trim();
      if (!text) {
        omitted.push(`${row.documento_nome} (sem texto extraível)`);
        continue;
      }
      const bytes = Buffer.byteLength(text, "utf8");
      if (totalBytes + bytes > MAX_REQUEST_FILE_BYTES) {
        omitted.push(`${row.documento_nome} (limite de tamanho por consulta)`);
        continue;
      }
      totalBytes += bytes;
      blocks.push({ type: "document", title, citations: { enabled: true }, source: { type: "text", media_type: "text/plain", data: text } });
    }
  }
  // Os documentos formam o prefixo estável da requisição: perguntas seguidas sobre o mesmo
  // edital reaproveitam o cache em vez de pagar a leitura completa de novo.
  if (blocks.length) blocks[blocks.length - 1].cache_control = { type: "ephemeral" };
  return { blocks, omitted };
}

export async function askEdital(db: DatabaseClient, licitacaoId: string, mode: EditalMode, question: string, context: { edital?: string | null; orgao?: string | null }, history: EditalTurn[] = []): Promise<EditalAnswer> {
  const { blocks, omitted } = await loadDocumentBlocks(db, licitacaoId);
  if (!blocks.length) {
    return { answer: "Nenhum anexo lido ainda. Clique em \"Ler anexos\" para baixar os documentos do PNCP ou envie o PDF do edital, e depois faça a pergunta.", citations: [], documents: 0, omitted };
  }
  const header = `Edital ${context.edital ?? "sem número"}${context.orgao ? `, ${context.orgao}` : ""}.`;
  const current = mode === "resumo" ? SUMMARY_REQUEST : question;
  // Os documentos ficam sempre na primeira mensagem: o prefixo continua igual entre perguntas
  // e o cache da leitura é reaproveitado ao longo da conversa.
  const turns = [...history.filter((t) => t.question && t.answer), { question: current, answer: "" }];
  const messages: MessageParam[] = [];
  turns.forEach((turn, i) => {
    if (i === 0) {
      const first: TextBlockParam = { type: "text", text: `${header}\n\n${turn.question}` };
      messages.push({ role: "user", content: [...blocks, first] });
    } else {
      messages.push({ role: "user", content: turn.question });
    }
    if (turn.answer) messages.push({ role: "assistant", content: turn.answer });
  });

  const client = getClaudeClient();
  const stream = client.messages.stream({
    model: CLAUDE_MODEL,
    max_tokens: mode === "resumo" ? 8000 : 4000,
    system: SYSTEM_PROMPT,
    messages,
  });
  const message = await stream.finalMessage();

  let answer = "";
  const citations: EditalCitation[] = [];
  const seen = new Set<string>();
  for (const block of message.content) {
    if (block.type !== "text") continue;
    answer += block.text;
    for (const citation of block.citations ?? []) {
      let item: EditalCitation | null = null;
      if (citation.type === "page_location") {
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
  if (message.stop_reason === "max_tokens") answer += "\n\n(Resposta interrompida pelo limite de tamanho. Faça uma pergunta mais específica.)";
  return { answer: answer.trim(), citations: citations.slice(0, 12), documents: blocks.length, omitted };
}
