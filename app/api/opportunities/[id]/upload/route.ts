import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ensureBucket } from "@/lib/server/documents";
import { rejectCrossSiteMutation } from "@/lib/server/http";
import { getSupabaseAdmin } from "@/lib/server/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Devolve um endereço assinado para o navegador enviar o PDF ou DOCX do edital direto ao bucket privado do
 * Supabase (sem passar pelo limite de tamanho das funções da Vercel). Depois o navegador chama /upload/complete.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const name = String(body.name || "");
  const size = Number(body.size || 0);
  const docx = /\.docx$/i.test(name);
  if (!/\.(pdf|docx)$/i.test(name)) return NextResponse.json({ error: "Envie um arquivo PDF ou DOCX." }, { status: 400 });
  if (!size || size > 20 * 1024 * 1024) return NextResponse.json({ error: "O arquivo precisa ter até 20 MB." }, { status: 400 });
  try {
    const db = getSupabaseAdmin();
    const { data: row } = await db.from("licitacoes").select("id").eq("id", id).maybeSingle();
    if (!row) return NextResponse.json({ error: "Licitação não encontrada." }, { status: 404 });
    await ensureBucket();
    const path = `upload/${id}/${randomUUID()}.${docx ? "docx" : "pdf"}`;
    const { data, error } = await db.storage.from("licitacoes").createSignedUploadUrl(path);
    if (error || !data) throw new Error(error?.message || "sem resposta do Supabase");
    return NextResponse.json({ path, signedUrl: data.signedUrl, contentType: docx ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf" });
  } catch (error) {
    return NextResponse.json({ error: `Não foi possível preparar o envio: ${error instanceof Error ? error.message : String(error)}` }, { status: 502 });
  }
}
