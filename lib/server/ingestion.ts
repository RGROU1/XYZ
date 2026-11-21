import { getSupabaseAdmin } from "@/lib/server/supabase";
import { scoreBySegment, parsePncpDate, pncpDate, regionForUf, safeNumber } from "@/lib/server/scoring";

const PNCP_OPEN_API = "https://pncp.gov.br/api/consulta/v1/contratacoes/proposta";
const PAGE_SIZE = 50;
const SEARCH_HORIZON_DAYS = 90;
const MAX_PAGES_PER_SYNC = 10;

type PncpRow = Record<string, any>;
type TermRow = { termo: string; peso: number; grupo_vocabulario_id: string; ativo: boolean };
type SegmentRow = { id: string; nome: string; grupo_vocabulario_id: string };

async function fetchPncpPage(page: number, dateFinal: string) {
  const url = new URL(PNCP_OPEN_API);
  url.searchParams.set("dataFinal", dateFinal);
  url.searchParams.set("pagina", String(page));
  url.searchParams.set("tamanhoPagina", String(PAGE_SIZE));
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (response.status === 204) return { data: [] as PncpRow[], totalPages: page, status: 204 };
      if ((response.status === 429 || response.status >= 500) && attempt < 1) {
        await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 700));
        continue;
      }
      if (!response.ok) throw new Error(`PNCP retornou HTTP ${response.status}.`);
      const body = await response.json();
      if (!Array.isArray(body.data)) throw new Error("A resposta pública do PNCP não contém a lista esperada em data[].");
      return { data: body.data as PncpRow[], totalPages: Number(body.totalPaginas || page), status: response.status };
    } catch (error) {
      lastError = error;
      if (attempt < 1) await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 700));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Falha ao consultar o PNCP.");
}

function toRow(item: PncpRow, scores: ReturnType<typeof scoreBySegment>, connectorId: string) {
  const org = item.orgaoEntidade ?? {};
  const unit = item.unidadeOrgao ?? {};
  const key = String(item.numeroControlePNCP ?? "").trim();
  const cnpj = String(org.cnpj ?? key.split("-")[0] ?? "");
  const year = Number(item.anoCompra || key.match(/\/(\d{4})$/)?.[1] || new Date().getFullYear());
  const sequence = Number(item.sequencialCompra || key.match(/-(\d+)\/\d{4}$/)?.[1] || 0);
  const uf = String(unit.ufSigla || "BR").toUpperCase().slice(0, 2);
  const municipality = String(unit.municipioNome || "");
  const controlKey = key || `${cnpj}-${year}-${sequence}`;
  const detailUrl = cnpj && sequence ? `https://pncp.gov.br/app/editais/${cnpj}/${year}/${sequence}` : null;
  const primary = scores[0];
  const object = String(item.objetoCompra || "").trim() || "Objeto não informado";
  const extra = String(item.informacaoComplementar || "").trim();
  const evidenceText = [object, extra].filter(Boolean).join("\n\n");
  const bestTerms = primary?.terms ?? [];
  const excerpt = evidenceText.slice(0, 450);
  return {
    chave_unica: controlKey,
    conector_id: connectorId,
    numero_edital: String(item.numeroCompra || item.processo || `${year}/${sequence || key}`),
    orgao: String(org.razaoSocial || org.nome || "Órgão não informado"),
    uf,
    regiao: regionForUf(uf),
    municipio: municipality,
    objeto: evidenceText || object,
    valor_estimado: safeNumber(item.valorTotalEstimado),
    data_abertura: parsePncpDate(item.dataAberturaProposta || item.dataPublicacaoPncp),
    data_encerramento: parsePncpDate(item.dataEncerramentoProposta, true),
    url_edital: detailUrl,
    segmento_principal_id: primary && primary.score > 0 ? primary.segmentId : null,
    aderencia_percentual: primary?.score ?? 0,
    sinal_em_anexo: false,
    termos_encontrados: bestTerms,
    evidencias_json: bestTerms.map((term) => ({ termo: term, fonte: "objeto da contratação no PNCP", trecho: excerpt })),
    fonte_json: item,
  };
}

export async function syncPncp(origin: "manual" | "agendada" = "manual") {
  const db = getSupabaseAdmin();
  const started = new Date().toISOString();
  const { data: connector, error: connectorError } = await db.from("conectores_fonte").select("id,total_coletado,config_json").eq("codigo", "pncp").maybeSingle();
  if (connectorError || !connector) throw new Error("O conector PNCP não está registrado. Execute primeiro supabase/schema.sql.");
  const { data: termRows, error: termError } = await db.from("mapa_termos").select("termo,peso,grupo_vocabulario_id,ativo").eq("ativo", true);
  if (termError) throw new Error("Não foi possível ler o mapa de termos do Supabase.");
  const { data: segmentRows, error: segmentError } = await db.from("segmentos").select("id,nome,grupo_vocabulario_id");
  if (segmentError || !segmentRows?.length) throw new Error("Não foi possível ler os segmentos do Supabase.");

  const { data: run, error: runError } = await db.from("sync_runs").insert({ conector_id: connector.id, origem: origin, status: "executando", iniciada_em: started }).select("id").single();
  if (runError) throw new Error("Não foi possível iniciar o registro da sincronização. Verifique se supabase/schema.sql foi aplicado.");

  let received = 0;
  let newCount = 0;
  try {
    const horizon = new Date();
    horizon.setUTCDate(horizon.getUTCDate() + SEARCH_HORIZON_DAYS);
    const dateFinal = pncpDate(horizon);
    const config = connector.config_json ?? {};
    const scanDay = new Date().toISOString().slice(0, 10);
    const firstPage = await fetchPncpPage(1, dateFinal);
    const totalPages = Math.max(1, firstPage.totalPages);
    const previousPage = config.scan_day === scanDay && config.scan_direction === "desc" && !config.scan_complete
      ? Number(config.next_page) : totalPages;
    const startPage = Number.isSafeInteger(previousPage) && previousPage > 0
      ? Math.min(previousPage, totalPages) : totalPages;
    const fetchDeadline = Date.now() + 110000;
    let nextPage = startPage;
    let scanComplete = false;
    const collected: PncpRow[] = [];
    // PNCP lists oldest publications first. Start at the last page to prioritize new notices.
    for (let page = startPage; page > Math.max(0, startPage - MAX_PAGES_PER_SYNC); page -= 1) {
      if (Date.now() >= fetchDeadline) break;
      const result = page === 1 ? firstPage : await fetchPncpPage(page, dateFinal);
      collected.push(...result.data);
      nextPage = page - 1;
      if (page === 1) {
        scanComplete = true;
        nextPage = 1;
        break;
      }
    }
    received = collected.length;

    const now = Date.now();
    const uniqueItems = new Map<string, PncpRow>();
    for (const item of collected) {
      if (item.numeroControlePNCP) uniqueItems.set(String(item.numeroControlePNCP), item);
    }
    const normalizedItems = Array.from(uniqueItems.values()).map((item) => {
      const text = [item.objetoCompra, item.informacaoComplementar].filter(Boolean).join(" ");
      const scores = scoreBySegment(text, termRows ?? [], segmentRows);
      return { item, scores, row: toRow(item, scores, connector.id) };
    }).filter(({ row }) => row.aderencia_percentual > 0 && row.data_encerramento && Date.parse(row.data_encerramento) > now && row.chave_unica.length > 5);

    const keys = normalizedItems.map(({ row }) => row.chave_unica);
    const priorStatuses = new Map<string, string>();
    const priorIds = new Map<string, string>();
    if (keys.length) {
      for (let offset = 0; offset < keys.length; offset += 300) {
        const batch = keys.slice(offset, offset + 300);
        const { data: existing, error: existingError } = await db.from("licitacoes").select("id,chave_unica,status_triagem").in("chave_unica", batch);
        if (existingError) throw new Error("Não foi possível conferir licitações existentes. A execução pode ser repetida.");
        for (const row of existing ?? []) {
          priorStatuses.set(row.chave_unica, row.status_triagem);
          priorIds.set(row.chave_unica, row.id);
        }
      }
    }
    newCount = keys.filter((key) => !priorStatuses.has(key)).length;
    const rows = normalizedItems.map(({ row }) => ({ ...row, status_triagem: priorStatuses.get(row.chave_unica) || "nova" }));
    let saved: Array<{ id: string; chave_unica: string }> = [];
    for (let offset = 0; offset < rows.length; offset += 100) {
      const { data, error } = await db.from("licitacoes").upsert(rows.slice(offset, offset + 100), { onConflict: "chave_unica" }).select("id,chave_unica");
      if (error) throw new Error(`Erro ao persistir licitações no Supabase: ${error.message}`);
      saved = saved.concat(data ?? []);
    }

    const segmentMappings = normalizedItems.flatMap(({ row, scores }) => {
      const id = saved.find((savedRow) => savedRow.chave_unica === row.chave_unica)?.id || priorIds.get(row.chave_unica);
      return id ? scores.filter((score) => score.score > 0).map((score) => ({ licitacao_id: id, segmento_id: score.segmentId, aderencia_percentual: score.score })) : [];
    });
    const savedIds = saved.map((row) => row.id);
    if (savedIds.length) {
      for (let offset = 0; offset < savedIds.length; offset += 300) {
        const ids = savedIds.slice(offset, offset + 300);
        await db.from("licitacao_segmentos").delete().in("licitacao_id", ids);
      }
    }
    for (let offset = 0; offset < segmentMappings.length; offset += 300) {
      const { error } = await db.from("licitacao_segmentos").insert(segmentMappings.slice(offset, offset + 300));
      if (error) throw new Error(`Erro ao gravar a classificação por segmento: ${error.message}`);
    }

    const finished = new Date().toISOString();
    await db.from("conectores_fonte").update({ status: "conectado", ativo: true, ultima_sincronizacao: finished, total_coletado: Number(connector.total_coletado || 0) + newCount, ultima_mensagem: null, config_json: { ...config, scan_day: scanDay, next_page: nextPage, horizon_days: SEARCH_HORIZON_DAYS, scan_complete: scanComplete, scan_direction: "desc" } }).eq("id", connector.id);
    await db.from("sync_runs").update({ status: "concluida", itens_recebidos: received, itens_novos: newCount, concluida_em: finished, mensagem: `${received} retornados; ${newCount} novos ou atualizados. Páginas a partir de ${startPage}; próxima ${nextPage}. Encerramento até ${dateFinal}.` }).eq("id", run.id);
    return { runId: run.id, received, newCount, saved: rows.length, pagesLimit: MAX_PAGES_PER_SYNC, finishedAt: finished, nextPage, scanComplete };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha inesperada na sincronização PNCP.";
    const finished = new Date().toISOString();
    await db.from("conectores_fonte").update({ status: "erro", ativo: false, ultima_mensagem: message.slice(0, 500) }).eq("id", connector.id);
    await db.from("sync_runs").update({ status: "erro", itens_recebidos: received, itens_novos: newCount, concluida_em: finished, mensagem: message.slice(0, 500) }).eq("id", run.id);
    throw error;
  }
}
