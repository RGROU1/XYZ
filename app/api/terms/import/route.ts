import { NextRequest, NextResponse } from "next/server";
import Papa from "papaparse";
import pdf from "pdf-parse";
import ExcelJS from "exceljs";
import { SEGMENTS } from "@/lib/shared/constants";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { rejectCrossSiteMutation } from "@/lib/server/http";

export const runtime = "nodejs";
const MAX_FILE_SIZE = 8 * 1024 * 1024;
const GROUPS: string[] = SEGMENTS.map((segment) => segment.id);

type Kind = "ancora" | "contexto" | "exclusao";
type Entry = { termo: string; tipo: Kind | null; tipoInvalido: boolean };

function parseKind(value: string): { tipo: Kind | null; invalid: boolean } {
  const key = value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (!key) return { tipo: null, invalid: false };
  if (["encontrar", "ancora"].includes(key)) return { tipo: "ancora", invalid: false };
  if (["reforcar", "contexto"].includes(key)) return { tipo: "contexto", invalid: false };
  if (["excluir", "exclusao"].includes(key)) return { tipo: "exclusao", invalid: false };
  return { tipo: null, invalid: true };
}

// Coluna A: termo (obrigatória). Coluna B: tipo (opcional: Encontrar, Reforçar ou Excluir; vazio = Encontrar).
function extractTerms(rows: unknown[][]): Entry[] {
  if (!rows.length) return [];
  const firstCell = String(rows[0]?.[0] ?? "").trim().toLocaleLowerCase("pt-BR");
  const start = ["termo", "palavra", "keyword", "term", "palavra-chave"].includes(firstCell) ? 1 : 0;
  return rows.slice(start).map((row) => {
    const kind = parseKind(String(row?.[1] ?? ""));
    return { termo: String(row?.[0] ?? "").trim().replace(/\s+/g, " "), tipo: kind.tipo, tipoInvalido: kind.invalid };
  }).filter((entry) => entry.termo);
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
    let values: Entry[] = [];
    if (["csv"].includes(extension || "")) {
      const parsed = Papa.parse<string[]>(buffer.toString("utf8"), { skipEmptyLines: true, delimiter: "" });
      values = extractTerms(parsed.data as unknown[][]);
    } else if (extension === "xlsx") {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
      const firstSheet = workbook.worksheets[0];
      const rows: unknown[][] = [];
      firstSheet?.eachRow((row) => rows.push([row.getCell(1).text, row.getCell(2).text]));
      values = extractTerms(rows);
    } else if (extension === "txt") {
      values = extractTerms(buffer.toString("utf8").split(/\r?\n/).map((line) => [line]));
    } else if (extension === "pdf") {
      if (buffer.subarray(0, 4).toString("ascii") !== "%PDF") return NextResponse.json({ error: "O arquivo não é um PDF válido." }, { status: 400 });
      const parsed = await pdf(buffer);
      values = extractTerms(String(parsed.text || "").split(/\r?\n/).map((line) => [line]));
    } else return NextResponse.json({ error: "Formato não suportado. Use CSV, XLSX, TXT ou PDF." }, { status: 415 });

    const db = getSupabaseAdmin();
    const { data: existing, error: existingError } = await db.from("mapa_termos").select("termo").eq("grupo_vocabulario_id", group);
    if (existingError) return NextResponse.json({ error: "Não foi possível ler os termos atuais da categoria." }, { status: 503 });
    const existingKeys = new Set((existing ?? []).map((row) => String(row.termo).toLocaleLowerCase("pt-BR")));

    const normalized: Array<{ termo: string; tipo: Kind }> = [];
    const seen = new Set<string>();
    const errors: Array<{ row: number; reason: string }> = [];
    let alreadyThere = 0;
    values.forEach((value, index) => {
      const term = value.termo;
      const key = term.toLocaleLowerCase("pt-BR");
      if (!term || term.length > 200 || /[\u0000-\u001F]/.test(term)) errors.push({ row: index + 1, reason: term.length > 200 ? "excede 200 caracteres" : "termo vazio ou inválido" });
      else if (value.tipoInvalido) errors.push({ row: index + 1, reason: "tipo inválido; use Encontrar, Reforçar ou Excluir" });
      else if (seen.has(key)) errors.push({ row: index + 1, reason: "duplicado no arquivo" });
      else if (existingKeys.has(key)) { seen.add(key); alreadyThere += 1; }
      else { seen.add(key); normalized.push({ termo: term, tipo: value.tipo ?? "ancora" }); }
    });
    if (!normalized.length) {
      if (alreadyThere) return NextResponse.json({ ok: true, imported: 0, existing: alreadyThere, invalid: errors.length, errors: errors.slice(0, 50) });
      return NextResponse.json({ error: "Nenhum termo válido encontrado.", errors: errors.slice(0, 50) }, { status: 400 });
    }
    const count = existingKeys.size;
    if (count + normalized.length > 150) return NextResponse.json({ error: `A categoria já tem ${count} termos; a importação de ${normalized.length} novos passaria do limite de 150.`, valid: normalized.length, errors: errors.slice(0, 50) }, { status: 409 });
    const rows = normalized.map((entry) => ({ grupo_vocabulario_id: group, termo: entry.termo, tipo: entry.tipo, origem: "planilha" as const }));
    const { data, error } = await db.from("mapa_termos").insert(rows).select("id");
    if (error) return NextResponse.json({ error: error.code === "23505" ? "Algum termo do arquivo já existe na categoria com grafia parecida; confira e tente de novo." : error.message.includes("Limite de 150") ? error.message : "Falha ao importar termos." }, { status: error.code === "23505" ? 409 : 400 });
    return NextResponse.json({ ok: true, imported: data?.length ?? 0, existing: alreadyThere, invalid: errors.length, errors: errors.slice(0, 50) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha ao ler o arquivo.";
    return NextResponse.json({ error: message.slice(0, 400) }, { status: 400 });
  }
}
