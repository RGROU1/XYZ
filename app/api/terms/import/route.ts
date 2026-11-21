import { NextRequest, NextResponse } from "next/server";
import Papa from "papaparse";
import pdf from "pdf-parse";
import ExcelJS from "exceljs";
import { SEGMENTS } from "@/lib/shared/constants";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const runtime = "nodejs";
const MAX_FILE_SIZE = 8 * 1024 * 1024;
const GROUPS: string[] = Array.from(new Set(SEGMENTS.map((segment) => segment.id === "insumos" || segment.id === "unitarizadora" ? "insumos_unitarizadora" : segment.id)));

function extractTerms(rows: unknown[][]) {
  if (!rows.length) return [];
  const firstCell = String(rows[0]?.[0] ?? "").trim().toLocaleLowerCase("pt-BR");
  const start = ["termo", "palavra", "keyword", "term"].includes(firstCell) ? 1 : 0;
  return rows.slice(start).map((row) => String(row?.[0] ?? "").trim().replace(/\s+/g, " ")).filter(Boolean);
}

export async function POST(request: NextRequest) {
  const originError = rejectCrossSiteMutation(request);
  if (originError) return originError;
  try {
    const form = await request.formData();
    const group = String(form.get("group") || "");
    const file = form.get("file");
    if (!GROUPS.includes(group)) return NextResponse.json({ error: "Grupo de vocabulário inválido." }, { status: 400 });
    if (!(file instanceof File)) return NextResponse.json({ error: "Selecione um arquivo CSV, XLSX, TXT ou PDF." }, { status: 400 });
    if (file.size > MAX_FILE_SIZE) return NextResponse.json({ error: "O arquivo deve ter até 8 MiB." }, { status: 413 });
    const buffer = Buffer.from(await file.arrayBuffer());
    const extension = file.name.split(".").pop()?.toLowerCase();
    let values: string[] = [];
    if (["csv"].includes(extension || "")) {
      const parsed = Papa.parse<string[]>(buffer.toString("utf8"), { skipEmptyLines: true, delimiter: "" });
      values = extractTerms(parsed.data as unknown[][]);
    } else if (extension === "xlsx") {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
      const firstSheet = workbook.worksheets[0];
      const rows: unknown[][] = [];
      firstSheet?.eachRow((row) => rows.push([row.getCell(1).text]));
      values = extractTerms(rows);
    } else if (extension === "txt") {
      values = extractTerms(buffer.toString("utf8").split(/\r?\n/).map((line) => [line]));
    } else if (extension === "pdf") {
      if (buffer.subarray(0, 4).toString("ascii") !== "%PDF") return NextResponse.json({ error: "O arquivo não é um PDF válido." }, { status: 400 });
      const parsed = await pdf(buffer);
      values = extractTerms(String(parsed.text || "").split(/\r?\n/).map((line) => [line]));
    } else return NextResponse.json({ error: "Formato não suportado. Use CSV, XLSX, TXT ou PDF." }, { status: 415 });

    const normalized: string[] = [];
    const seen = new Set<string>();
    const errors: Array<{ row: number; reason: string }> = [];
    values.forEach((value, index) => {
      const term = value.trim().replace(/\s+/g, " ");
      const key = term.toLocaleLowerCase("pt-BR");
      if (!term || term.length > 200 || /[\u0000-\u001F]/.test(term)) errors.push({ row: index + 1, reason: term.length > 200 ? "excede 200 caracteres" : "termo vazio ou inválido" });
      else if (seen.has(key)) errors.push({ row: index + 1, reason: "duplicado no arquivo" });
      else { seen.add(key); normalized.push(term); }
    });
    if (!normalized.length) return NextResponse.json({ error: "Nenhum termo válido encontrado.", errors: errors.slice(0, 50) }, { status: 400 });
    const db = getSupabaseAdmin();
    const { count, error: countError } = await db.from("mapa_termos").select("id", { count: "exact", head: true }).eq("grupo_vocabulario_id", group);
    if (countError) return NextResponse.json({ error: "Não foi possível validar o limite do grupo." }, { status: 503 });
    if ((count ?? 0) + normalized.length > 150) return NextResponse.json({ error: `O grupo já possui ${count ?? 0} termos; a importação excederia o limite de 150.`, valid: normalized.length, errors: errors.slice(0, 50) }, { status: 409 });
    const rows = normalized.map((termo) => ({ grupo_vocabulario_id: group, termo, origem: "planilha" as const }));
    const { data, error } = await db.from("mapa_termos").insert(rows).select("id");
    if (error) return NextResponse.json({ error: error.code === "23505" ? "A importação inclui termos já existentes no grupo; remova duplicatas antes de importar." : error.message.includes("Limite de 150") ? error.message : "Falha ao importar termos." }, { status: error.code === "23505" ? 409 : 400 });
    return NextResponse.json({ ok: true, imported: data?.length ?? 0, invalid: errors.length, errors: errors.slice(0, 50) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha ao ler o arquivo.";
    return NextResponse.json({ error: message.slice(0, 400) }, { status: 400 });
  }
}
