import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { rejectCrossSiteMutation } from "@/lib/server/http";
import { rescoreIfVocabularyChanged } from "@/lib/server/rescore";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const db = getSupabaseAdmin();
    // Termo novo ou alterado no Supabase: recalcula a base antes de mostrar a nota deste edital.
    await rescoreIfVocabularyChanged().catch(() => null);
    const [opportunity, docs, segments, vocab] = await Promise.all([
      db.from("licitacoes").select("*").eq("id", id).maybeSingle(),
      db.from("edital_documentos").select("id,documento_nome,url_origem,status_processamento,paginas,mensagem_erro,storage_path").eq("licitacao_id", id).order("created_at", { ascending: true }),
      db.from("licitacao_segmentos").select("segmento_id,aderencia_percentual,segmentos(nome,cor_hex)").eq("licitacao_id", id).order("aderencia_percentual", { ascending: false }),
      db.from("mapa_termos").select("termo,grupo_vocabulario_id").eq("ativo", true).neq("tipo", "exclusao"),
    ]);
    if (opportunity.error || !opportunity.data) return NextResponse.json({ error: "Licitação não encontrada." }, { status: 404 });
    if (docs.error || segments.error) return NextResponse.json({ error: "Não foi possível carregar detalhes dos anexos." }, { status: 503 });
    // Vocabulário ativo inteiro: o documento é marcado com todos os termos do Mapa de termos, não só os achados no objeto.
    return NextResponse.json({ opportunity: opportunity.data, documents: (docs.data ?? []).map(({ storage_path, ...doc }) => ({ ...doc, has_file: Boolean(storage_path) })), segments: segments.data ?? [], vocabulary: (vocab.data ?? []).map((row) => ({ termo: row.termo, grupo: row.grupo_vocabulario_id })) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Supabase indisponível ou ainda sem configuração inicial." }, { status: 503 });
  }
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const allowed = ["nova", "em_analise", "aprovada", "descartada"];
  if (!allowed.includes(body.status)) return NextResponse.json({ error: "Status de triagem inválido." }, { status: 400 });
  const reason = typeof body.motivo === "string" ? body.motivo.trim().slice(0, 300) : "";
  if (body.status === "descartada" && !reason) return NextResponse.json({ error: "Informe o motivo do descarte." }, { status: 400 });
  try {
    const { data, error } = await getSupabaseAdmin().from("licitacoes").update({ status_triagem: body.status, motivo_descarte: body.status === "descartada" ? reason : null, triagem_atualizada_em: new Date().toISOString() }).eq("id", id).select("id,status_triagem,motivo_descarte,triagem_atualizada_em").maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Não foi possível atualizar o status." }, { status: error ? 503 : 404 });
    return NextResponse.json({ ok: true, data });
  } catch {
    return NextResponse.json({ error: "Supabase indisponível." }, { status: 503 });
  }
}
