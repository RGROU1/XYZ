import { getSupabaseAdmin } from "@/lib/server/supabase";

export type PncpRef = { cnpj: string; year: number; sequence: number };
export type PncpFile = { seq: number; name: string; type: string | null; publishedAt: string | null };

/** Monta a referência da compra no PNCP (CNPJ do órgão, ano e sequencial) a partir do registro salvo. */
export async function loadPncpRef(licitacaoId: string): Promise<PncpRef | null> {
  const { data, error } = await getSupabaseAdmin().from("licitacoes").select("chave_unica,fonte_json").eq("id", licitacaoId).maybeSingle();
  if (error || !data) return null;
  const source = (data.fonte_json || {}) as Record<string, any>;
  const key = String(data.chave_unica || "");
  const cnpj = String(source.orgaoEntidade?.cnpj || key.split("-")[0] || "").replace(/\D/g, "");
  const year = Number(source.anoCompra || key.match(/\/(\d{4})$/)?.[1] || 0);
  const sequence = Number(source.sequencialCompra || key.match(/-(\d+)\/\d{4}$/)?.[1] || 0);
  if (!/^\d{14}$/.test(cnpj) || !year || !sequence) return null;
  return { cnpj, year, sequence };
}

export const pncpFilesUrl = (ref: PncpRef) => `https://pncp.gov.br/pncp-api/v1/orgaos/${ref.cnpj}/compras/${ref.year}/${ref.sequence}/arquivos`;

/** Lista os arquivos publicados no PNCP para a compra. Campos conforme a API de consulta do PNCP. */
export async function listPncpFiles(ref: PncpRef): Promise<PncpFile[]> {
  const response = await fetch(pncpFilesUrl(ref), { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`O PNCP não forneceu a lista de arquivos (HTTP ${response.status}).`);
  const body = await response.json();
  const items: Array<Record<string, any>> = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [];
  return items
    .filter((item) => item.statusAtivo !== false)
    .map((item, index) => ({
      seq: Number(item.sequencialDocumento ?? index + 1),
      name: String(item.titulo || item.nomeArquivo || item.tipoDocumentoNome || `Arquivo ${index + 1}`).slice(0, 240),
      type: item.tipoDocumentoNome ? String(item.tipoDocumentoNome) : null,
      publishedAt: item.dataPublicacaoPncp ? String(item.dataPublicacaoPncp) : null,
    }))
    .filter((file) => Number.isInteger(file.seq) && file.seq > 0);
}
