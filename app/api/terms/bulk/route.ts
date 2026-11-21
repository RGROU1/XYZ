import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";

export async function POST(request: NextRequest) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  const body = await request.json().catch(() => ({}));
  const ids = Array.isArray(body.ids) ? Array.from(new Set(body.ids.filter((id: unknown) => typeof id === "string" && id.length < 80))) : [];
  const action = body.action;
  if (!ids.length || ids.length > 150 || !["enable", "disable", "delete"].includes(action)) return NextResponse.json({ error: "Selecione até 150 termos e uma operação válida." }, { status: 400 });
  try {
    const db = getSupabaseAdmin();
    const result = action === "delete" ? await db.from("mapa_termos").delete({ count: "exact" }).in("id", ids) : await db.from("mapa_termos").update({ ativo: action === "enable" }).in("id", ids);
    if (result.error) return NextResponse.json({ error: "Não foi possível concluir a operação em lote." }, { status: 503 });
    return NextResponse.json({ ok: true, affected: result.count ?? ids.length });
  } catch { return NextResponse.json({ error: "Supabase indisponível." }, { status: 503 }); }
}
import { rejectCrossSiteMutation } from "@/lib/server/http";
