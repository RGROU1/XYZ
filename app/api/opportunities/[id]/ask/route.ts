import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { embedQuery } from "@/lib/server/documents";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { normalizeTerm } from "@/lib/server/scoring";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 120;
type Context = { params: Promise<{ id: string }> };

type Chunk = { chunk_id: string; documento_nome: string; pagina: number | null; secao: string | null; conteudo: string; similaridade: number };

export async function POST(request: NextRequest, { params }: Context) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: "Configure OPENAI_API_KEY para habilitar perguntas documentais." }, { status: 503 });
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 1200) : "";
  if (question.length < 3) return NextResponse.json({ error: "Escreva um termo ou uma pergunta com pelo menos 3 caracteres." }, { status: 400 });
  try {
    const db = getSupabaseAdmin();
    const { data: opportunity } = await db.from("licitacoes").select("id,numero_edital,orgao").eq("id", id).maybeSingle();
    if (!opportunity) return NextResponse.json({ error: "Licitação não encontrada." }, { status: 404 });
    const queryVector = await embedQuery(question);
    const { data, error } = await db.rpc("match_edital_chunks", { p_query_embedding: queryVector, p_licitacao_id: id, p_match_count: 8 });
    if (error) return NextResponse.json({ error: "Não foi possível consultar os embeddings. Verifique se o schema pgvector está aplicado." }, { status: 503 });
    const chunks = ((data ?? []) as Chunk[]).filter((chunk) => Number(chunk.similaridade) >= 0.18).slice(0, 6);
    if (!chunks.length) return NextResponse.json({ answer: "Não encontrei evidência suficiente nos anexos processados para responder com segurança.", citations: [] });

    const contextText = chunks.map((chunk) => `ID ${chunk.chunk_id} | ${chunk.documento_nome} | seção ${chunk.secao ?? "não identificada"} | página ${chunk.pagina ?? "não identificada"}\n${chunk.conteudo}`).join("\n\n---\n\n");
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const completion = await client.chat.completions.create({
      model: "gpt-4.1-mini",
      temperature: 0.1,
      max_tokens: 900,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Você responde perguntas sobre um edital usando EXCLUSIVAMENTE os trechos fornecidos pelo sistema. Se a evidência não responder claramente, diga que não é possível confirmar pelo material localizado. Não use conhecimento externo, não invente requisitos, prazos, valores nem páginas. Responda em português. Retorne somente JSON válido: {\"answer\":string,\"citations\":[{\"chunk_id\":string,\"quote\":string}]}. Cada quote deve ser uma transcrição curta e literal do trecho citado; cite apenas IDs fornecidos." },
        { role: "user", content: JSON.stringify({ pergunta: question, edital: opportunity.numero_edital, trechos: contextText }) },
      ],
    });
    const raw = completion.choices[0]?.message.content || "{}";
    const parsed = JSON.parse(raw) as { answer?: unknown; citations?: Array<{ chunk_id?: unknown; quote?: unknown }> };
    const citations = (Array.isArray(parsed.citations) ? parsed.citations : []).flatMap((citation) => {
      const chunk = chunks.find((entry) => entry.chunk_id === citation.chunk_id);
      if (!chunk) return [];
      const quote = typeof citation.quote === "string" ? citation.quote.trim() : "";
      const exact = quote && normalizeTerm(chunk.conteudo).includes(normalizeTerm(quote));
      return [{ document: chunk.documento_nome, section: chunk.secao, page: chunk.pagina, excerpt: exact ? quote : chunk.conteudo.slice(0, 420), chunkId: chunk.chunk_id }];
    }).slice(0, 4);
    const answer = typeof parsed.answer === "string" ? parsed.answer.slice(0, 4000) : "Não foi possível formular uma resposta segura com os trechos encontrados.";
    if (!citations.length) return NextResponse.json({ answer: "Não encontrei citação verificável suficiente nos anexos para responder com segurança.", citations: [] });
    return NextResponse.json({ answer, citations });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha ao responder a pergunta.";
    return NextResponse.json({ error: message.slice(0, 400) }, { status: 502 });
  }
}
