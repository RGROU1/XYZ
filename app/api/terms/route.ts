import { NextRequest, NextResponse } from "next/server";
import { SEGMENTS } from "@/lib/shared/constants";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const dynamic = "force-dynamic";
const GROUPS: string[] = SEGMENTS.map((segment) => segment.id);
const validGroup = (group: string) => GROUPS.includes(group);

export async function GET(request: NextRequest) {
  const group = request.nextUrl.searchParams.get("group");
  if (group && !validGroup(group)) return NextResponse.json({ error: "Grupo de vocabulário inválido." }, { status: 400 });
  try {
    const db = getSupabaseAdmin();
    let query = db.from("mapa_termos").select("id,grupo_vocabulario_id,termo,ativo,peso,origem,tipo,observacao,created_at").order("grupo_vocabulario_id").order("termo");
    if (group) query = query.eq("grupo_vocabulario_id", group);
    const { data, error } = await query;
    if (error) return NextResponse.json({ error: "Não foi possível carregar os termos." }, { status: 503 });
    const terms = data ?? [];
    // O contador de cada categoria vem da tabela inteira, não só da categoria aberta.
    const { data: all } = await db.from("mapa_termos").select("grupo_vocabulario_id");
    const used = (key: string) => (all ?? terms).filter((item) => item.grupo_vocabulario_id === key).length;
    return NextResponse.json({ terms, limits: Object.fromEntries(GROUPS.map((key) => [key, { used: used(key), maximum: 150 }])) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Supabase indisponível ou não configurado." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  const body = await request.json().catch(() => ({}));
  const group = typeof body.group === "string" ? body.group : "";
  const term = typeof body.term === "string" ? body.term.trim().replace(/\s+/g, " ") : "";
  const weight = Number(body.weight ?? 1);
  const kind = body.tipo === undefined ? "ancora" : body.tipo;
  if (!["ancora", "contexto", "exclusao", "generico"].includes(kind)) return NextResponse.json({ error: "Tipo deve ser ancora, contexto, generico ou exclusao." }, { status: 400 });
  const strength = body.forca_exclusao;
  if (strength !== undefined && !["absoluta", "semantica"].includes(strength)) return NextResponse.json({ error: "Força da exclusão deve ser absoluta ou semantica." }, { status: 400 });
  if (!validGroup(group) || !term || term.length > 200 || /[\u0000-\u001F]/.test(term) || !Number.isFinite(weight) || weight < 0.01 || weight > 9.99) return NextResponse.json({ error: "Grupo, termo (até 200 caracteres) ou peso inválido." }, { status: 400 });
  try {
    const { data, error } = await getSupabaseAdmin().from("mapa_termos").insert({ grupo_vocabulario_id: group, termo: term, peso: weight, tipo: kind, origem: "manual", ...(strength ? { forca_exclusao: strength } : {}) }).select("id,grupo_vocabulario_id,termo,ativo,peso,origem,tipo,observacao,created_at").single();
    if (error) return NextResponse.json({ error: error.code === "23505" ? "Esse termo já existe no grupo." : error.message.includes("Limite de 150") ? error.message : "Não foi possível salvar o termo." }, { status: error.code === "23505" ? 409 : 400 });
    return NextResponse.json({ term: data }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Supabase indisponível." }, { status: 503 });
  }
}
