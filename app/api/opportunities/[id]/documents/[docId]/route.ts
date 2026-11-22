import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Context = { params: Promise<{ id: string; docId: string }> };

/** Entrega um documento do edital já guardado no bucket privado do Supabase (enviado ou baixado antes). */
export async function GET(request: NextRequest, { params }: Context) {
  const { id, docId } = await params;
  try {
    const db = getSupabaseAdmin();
    const { data: doc } = await db.from("edital_documentos").select("documento_nome,storage_path,mime_type").eq("id", docId).eq("licitacao_id", id).maybeSingle();
    if (!doc?.storage_path) return NextResponse.json({ error: "Documento não encontrado." }, { status: 404 });
    const { data: file, error } = await db.storage.from("licitacoes").download(doc.storage_path);
    if (error || !file) return NextResponse.json({ error: "Arquivo indisponível no armazenamento." }, { status: 404 });
    const download = request.nextUrl.searchParams.get("download") === "1";
    const name = String(doc.documento_nome || "edital").replace(/[^\w.\- ]+/g, "_").slice(0, 120);
    return new Response(file.stream(), { headers: { "content-type": doc.mime_type || file.type || "application/pdf", "content-disposition": `${download ? "attachment" : "inline"}; filename="${name}"`, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao abrir o documento." }, { status: 502 });
  }
}
