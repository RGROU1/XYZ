import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { rejectCrossSiteMutation } from "@/lib/server/http";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const update: Record<string, unknown> = {};
  if (typeof body.ativo === "boolean") update.ativo = body.ativo;
  if (typeof body.termo === "string") {
    const term = body.termo.trim().replace(/\s+/g, " ");
    if (!term || term.length > 200 || /[\u0000-\u001F]/.test(term)) return NextResponse.json({ error: "Termo inválido." }, { status: 400 });
    update.termo = term;
  }
  if (body.peso !== undefined) {
    const weight = Number(body.peso);
    if (!Number.isFinite(weight) || weight < 0.01 || weight > 9.99) return NextResponse.json({ error: "Peso deve estar entre 0,01 e 9,99." }, { status: 400 });
    update.peso = weight;
  }
  if (body.tipo !== undefined) {
    if (!["ancora", "contexto", "exclusao", "generico"].includes(body.tipo)) return NextResponse.json({ error: "Tipo deve ser ancora, contexto, generico ou exclusao." }, { status: 400 });
    update.tipo = body.tipo;
  }
  if (body.forca_exclusao !== undefined) {
    if (!["absoluta", "semantica"].includes(body.forca_exclusao)) return NextResponse.json({ error: "Força da exclusão deve ser absoluta ou semantica." }, { status: 400 });
    update.forca_exclusao = body.forca_exclusao;
  }
  if (!Object.keys(update).length) return NextResponse.json({ error: "Nenhuma alteração válida informada." }, { status: 400 });
  try {
    const { data, error } = await getSupabaseAdmin().from("mapa_termos").update(update).eq("id", id).select("id,grupo_vocabulario_id,termo,ativo,peso,origem,tipo,observacao,created_at").maybeSingle();
    if (error) return NextResponse.json({ error: error.code === "23505" ? "Esse termo já existe no grupo." : "Não foi possível atualizar o termo." }, { status: error.code === "23505" ? 409 : 400 });
    if (!data) return NextResponse.json({ error: "Termo não encontrado." }, { status: 404 });
    return NextResponse.json({ term: data });
  } catch { return NextResponse.json({ error: "Supabase indisponível." }, { status: 503 }); }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  const { id } = await params;
  try {
    const { error, count } = await getSupabaseAdmin().from("mapa_termos").delete({ count: "exact" }).eq("id", id);
    if (error) return NextResponse.json({ error: "Não foi possível excluir o termo." }, { status: 503 });
    return count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Termo não encontrado." }, { status: 404 });
  } catch { return NextResponse.json({ error: "Supabase indisponível." }, { status: 503 }); }
}
