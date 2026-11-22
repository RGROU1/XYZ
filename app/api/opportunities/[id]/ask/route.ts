import { NextRequest, NextResponse } from "next/server";
import { askEdital, hasClaudeConfig } from "@/lib/server/claude";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Context) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  if (!hasClaudeConfig()) return NextResponse.json({ error: "A chave da API do Claude não está cadastrada. Cadastre ANTHROPIC_API_KEY nas variáveis de ambiente da Vercel e faça um novo deploy." }, { status: 503 });
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const mode = body.mode === "resumo" ? "resumo" : "pergunta";
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 1200) : "";
  if (mode === "pergunta" && question.length < 3) return NextResponse.json({ error: "Escreva uma pergunta com pelo menos 3 caracteres." }, { status: 400 });
  try {
    const db = getSupabaseAdmin();
    const { data: opportunity } = await db.from("licitacoes").select("id,numero_edital,orgao").eq("id", id).maybeSingle();
    if (!opportunity) return NextResponse.json({ error: "Licitação não encontrada." }, { status: 404 });
    const result = await askEdital(db, id, mode, question, { edital: opportunity.numero_edital, orgao: opportunity.orgao });
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha ao consultar os anexos.";
    return NextResponse.json({ error: `A API do Claude não conseguiu ler os anexos: ${message.slice(0, 300)}` }, { status: 502 });
  }
}
