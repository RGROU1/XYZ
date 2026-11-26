import { NextRequest, NextResponse } from "next/server";
import { askEdital, DailyLimitError, hasClaudeConfig, type EditalTurn } from "@/lib/server/claude";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const runtime = "nodejs";
// Região São Paulo: a pergunta pode baixar os anexos do PNCP, que falha a partir dos EUA.
export const preferredRegion = "gru1";
export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Context) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  if (!hasClaudeConfig()) return NextResponse.json({ error: "A chave da API do Claude não está cadastrada. Cadastre ANTHROPIC_API_KEY nas variáveis de ambiente da Vercel e faça um novo deploy." }, { status: 503 });
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const mode = body.mode === "resumo" ? "resumo" : "pergunta";
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 2000) : "";
  // Até 3 trocas anteriores da conversa, para perguntas de acompanhamento ("e o prazo disso?").
  const history: EditalTurn[] = (Array.isArray(body.history) ? body.history : [])
    .filter((t: unknown): t is Record<string, unknown> => typeof t === "object" && t !== null)
    .map((t: Record<string, unknown>) => ({ question: String(t.question ?? "").trim().slice(0, 2000), answer: String(t.answer ?? "").trim().slice(0, 8000) }))
    .filter((t: EditalTurn) => t.question && t.answer)
    .slice(-3);
  if (mode === "pergunta" && question.length < 3) return NextResponse.json({ error: "Escreva uma pergunta com pelo menos 3 caracteres." }, { status: 400 });
  try {
    const db = getSupabaseAdmin();
    const { data: opportunity } = await db.from("licitacoes").select("id,numero_edital,orgao").eq("id", id).maybeSingle();
    if (!opportunity) return NextResponse.json({ error: "Licitação não encontrada." }, { status: 404 });
    const result = await askEdital(db, id, mode, question, { edital: opportunity.numero_edital, orgao: opportunity.orgao }, history);
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof DailyLimitError) return NextResponse.json({ error: error.message }, { status: 429 });
    const message = error instanceof Error ? error.message : "Falha ao consultar os anexos.";
    return NextResponse.json({ error: `A API do Claude não conseguiu ler os anexos: ${message.slice(0, 300)}` }, { status: 502 });
  }
}
