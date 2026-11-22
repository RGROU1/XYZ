import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { REGIONS, SEGMENTS, TRIAGE_STATUSES } from "@/lib/shared/constants";
import { rescoreIfVocabularyChanged } from "@/lib/server/rescore";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const requestedPage = Number(params.get("page") || 1);
    const requestedPageSize = Number(params.get("pageSize") || 20);
    const page = Number.isFinite(requestedPage) ? Math.min(100000, Math.max(1, Math.floor(requestedPage))) : 1;
    const pageSize = Number.isFinite(requestedPageSize) ? Math.min(50, Math.max(10, Math.floor(requestedPageSize))) : 20;
    const validSegments = new Set<string>(SEGMENTS.map((segment) => segment.id));
    const segments = Array.from(new Set((params.get("segments") || "").split(",").filter((value) => validSegments.has(value))));
    const validUfs = new Set(Object.keys(REGIONS));
    const ufs = Array.from(new Set((params.get("ufs") || "").split(",").filter((value) => validUfs.has(value.toUpperCase())).map((value) => value.toUpperCase())));
    const search = (params.get("search") || "").trim().replace(/[%,().]/g, " ").slice(0, 120);
    const region = params.get("region");
    const minScore = Number(params.get("minScore") ?? "0");
    const status = params.get("status");
    const fromDate = params.get("fromDate");
    const toDate = params.get("toDate");
    if (region && region !== "Brasil" && !Object.values(REGIONS).includes(region)) return NextResponse.json({ error: "Região inválida." }, { status: 400 });
    if (!Number.isFinite(minScore) || minScore < 0 || minScore > 100) return NextResponse.json({ error: "Aderência mínima deve estar entre 0 e 100." }, { status: 400 });
    if (status && !TRIAGE_STATUSES.some((entry) => entry.id === status)) return NextResponse.json({ error: "Status de triagem inválido." }, { status: 400 });
    const parseDate = (value: string | null, end = false) => {
      if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
      return new Date(`${value}T${end ? "23:59:59.999" : "00:00:00"}-03:00`).toISOString();
    };
    const from = fromDate ? parseDate(fromDate) : null;
    const to = toDate ? parseDate(toDate, true) : null;
    if ((fromDate && !from) || (toDate && !to) || (from && to && from > to)) return NextResponse.json({ error: "Intervalo de datas inválido." }, { status: 400 });
    // Termo novo ou alterado no Supabase: recalcula a base antes de listar, para a ordem e as notas já virem certas.
    await rescoreIfVocabularyChanged().catch(() => null);
    const { data, error } = await getSupabaseAdmin().rpc("filtrar_oportunidades", {
      p_segmentos: segments.length ? segments : null,
      p_ufs: ufs.length ? ufs : null,
      p_regiao: region && region !== "Brasil" ? region : null,
      p_aderencia_minima: Math.floor(minScore),
      p_status: status || null,
      p_texto: search || null,
      p_encerramento_de: from,
      p_encerramento_ate: to,
      p_limite: pageSize,
      p_offset: (page - 1) * pageSize,
    });
    if (error) return NextResponse.json({ error: "Não foi possível consultar as oportunidades. Confira se a função filtrar_oportunidades da versão atual do schema Supabase foi aplicada." }, { status: 503 });
    const total = Number(data?.[0]?.total_count ?? 0);
    const rows: Array<Record<string, unknown>> = data ?? [];
    if (rows.length) {
      const { data: extra } = await getSupabaseAdmin().from("licitacoes").select("id,modalidade:fonte_json->>modalidadeNome").in("id", rows.map((row) => row.id as string));
      const byId = new Map((extra ?? []).map((row: { id: string; modalidade: string | null }) => [row.id, row.modalidade]));
      rows.forEach((row) => { row.modalidade = byId.get(row.id as string) ?? null; });
    }
    return NextResponse.json({ data: rows, total, page, pageSize, pages: Math.ceil(total / pageSize) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Supabase indisponível ou ainda sem configuração inicial." }, { status: 503 });
  }
}
