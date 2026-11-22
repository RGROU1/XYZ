import { getSupabaseAdmin } from "@/lib/server/supabase";

export type PncpRef = { cnpj: string; year: number; sequence: number };
export type PncpFile = { seq: number; name: string; type: string | null; publishedAt: string | null };

/** Lê CNPJ, ano e sequencial oficial a partir do numeroControlePNCP (formato CNPJ-1-SEQUENCIAL/ANO). O número do edital nunca entra aqui. */
export function refFromControl(control: unknown): PncpRef | null {
  const m = String(control ?? "").trim().match(/^(\d{14})-\d+-(\d+)\/(\d{4})$/);
  if (!m) return null;
  const sequence = Number(m[2]);
  return sequence > 0 ? { cnpj: m[1], year: Number(m[3]), sequence } : null;
}

/** Monta a referência da compra no PNCP (CNPJ do órgão, ano e sequencial) a partir do registro salvo. */
export async function loadPncpRef(licitacaoId: string): Promise<PncpRef | null> {
  const { data, error } = await getSupabaseAdmin().from("licitacoes").select("chave_unica,fonte_json").eq("id", licitacaoId).maybeSingle();
  if (error || !data) return null;
  const source = (data.fonte_json || {}) as Record<string, any>;
  const key = String(data.chave_unica || "");
  const official = refFromControl(source.numeroControlePNCP) ?? refFromControl(key);
  if (official) return official;
  const cnpj = String(source.orgaoEntidade?.cnpj || key.split("-")[0] || "").replace(/\D/g, "");
  const year = Number(source.anoCompra || key.match(/\/(\d{4})$/)?.[1] || 0);
  const sequence = Number(source.sequencialCompra || key.match(/-(\d+)\/\d{4}$/)?.[1] || 0);
  if (!/^\d{14}$/.test(cnpj) || !year || !sequence) return null;
  return { cnpj, year, sequence };
}

export const pncpFilesUrl = (ref: PncpRef) => `https://pncp.gov.br/pncp-api/v1/orgaos/${ref.cnpj}/compras/${ref.year}/${ref.sequence}/arquivos`;

/** Lista os arquivos publicados no PNCP para a compra. Campos conforme a API de consulta do PNCP. */
export async function listPncpFiles(ref: PncpRef): Promise<PncpFile[]> {
  // Dois endereços públicos do mesmo serviço; se o primeiro falhar, tenta o segundo.
  const urls = [pncpFilesUrl(ref), `https://pncp.gov.br/api/pncp/v1/orgaos/${ref.cnpj}/compras/${ref.year}/${ref.sequence}/arquivos`];
  let body: unknown = null;
  let lastError = "";
  // Cada endereço até 2 vezes; 5xx e falha de rede do PNCP costumam ser passageiros.
  outer: for (const url of urls) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        const response = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(12000) });
        if (response.status === 404) return [];
        if (!response.ok) { lastError = `HTTP ${response.status}`; if (response.status >= 500 || response.status === 429) continue; break; }
        body = await response.json();
        break outer;
      } catch (error) {
        lastError = error instanceof Error && error.name === "TimeoutError" ? "o PNCP não respondeu em 12 s" : error instanceof Error ? error.message : String(error);
      }
    }
  }
  if (body === null) throw new Error(`O PNCP não forneceu a lista de arquivos (${lastError}; servidor ${process.env.VERCEL_REGION || "local"}).`);
  const data = body as { data?: Array<Record<string, any>> } | Array<Record<string, any>>;
  const items: Array<Record<string, any>> = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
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
