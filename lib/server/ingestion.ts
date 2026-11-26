import { getSupabaseAdmin } from "@/lib/server/supabase";
import { hasAnalysisColumn } from "@/lib/server/rescore";
import { mergeTriage, passesHealthGate, recordFor, triageByContext, triageEnabled, triageRecordOf, triageScore, triageStateOf, type TriageState } from "@/lib/server/cascade/context-triage";
import { NEURO_VERSION, neuroAnalysis, neuroClassify, neuroPrefilter, neuroScores, persistNeuroDetails, storedVerdict, type NeuroResult } from "@/lib/server/neuro/ingest";
import { neuroEnabled, semanticProvider, type SemanticVerdict } from "@/lib/server/neuro/semantic";
import { analysisFor, scoreBySegment, worthKeeping, type IdfMap, parsePncpDate, pncpDate, regionForUf, safeNumber } from "@/lib/server/scoring";

const PNCP_OPEN_API = "https://pncp.gov.br/api/consulta/v1/contratacoes/proposta";
const PAGE_SIZE = 50;
/** Janela de encerramento: a coleta roda todo dia, então 15 dias bastam para não perder editais. */
export const SEARCH_HORIZON_DAYS = 15;
/**
 * Modalidades consultadas (códigos do PNCP): 6 Pregão eletrônico, 8 Dispensa, 4 Concorrência eletrônica,
 * 7 Pregão presencial, 5 Concorrência presencial. Credenciamento (12) fica de fora: na base de 21/11/2026
 * eram 483 de 957 editais, quase sempre serviços.
 */
export const MODALITIES = [6, 8, 4, 7, 5] as const;
/** Uma página por vez: com 4 em paralelo o PNCP passou a responder HTTP 429 (limite de requisições). */
const PARALLEL_PAGES = 1;
/** Pausa entre páginas: com 0,4 s o PNCP começava a responder 429 depois de poucas páginas. */
const PAGE_PAUSE_MS = 1200;
/** Uma varredura que não termina em 7 dias recomeça, para não trabalhar com uma lista velha. */
const SWEEP_MAX_DAYS = 7;
const FETCH_BUDGET_MS = 230000;
/** Com a triagem por contexto ligada, a leitura do PNCP para mais cedo e deixa tempo para a IA na mesma execução. */
const FETCH_BUDGET_WITH_TRIAGE_MS = 160000;
const TRIAGE_BUDGET_MS = 75000;
/** Motor neuro-simbólico: leitura do PNCP mais curta, para sobrar tempo à leitura semântica na mesma execução. */
const FETCH_BUDGET_NEURO_MS = 100000;
/** Peneira + itens + juiz. O juiz (modelo mais capaz) é mais lento: fica com a maior parte do tempo. */
const NEURO_BUDGET_MS = 150000;
/** Com o Claude, a leitura de páginas para quando já há este número de editais da saúde com prazo aberto (o resto fica para o próximo lote). */
const NEURO_CAP = Math.max(50, Number(process.env.RADAR_NEURO_POR_LOTE ?? 600) || 600);

/** CNPJ, ano e sequencial da compra no PNCP (para o link e para baixar os itens). */
function pncpIds(item: PncpRow) {
  const key = String(item.numeroControlePNCP ?? "").trim();
  const official = key.match(/^(\d{14})-\d+-(\d+)\/(\d{4})$/);
  if (official) return { cnpj: official[1], year: Number(official[3]), sequence: Number(official[2]) };
  const cnpj = String(item.orgaoEntidade?.cnpj ?? key.split("-")[0] ?? "").replace(/\D/g, "");
  const year = Number(item.anoCompra || key.match(/\/(\d{4})$/)?.[1] || new Date().getFullYear());
  const sequence = Number(item.sequencialCompra || 0);
  return { cnpj, year, sequence };
}

type PncpRow = Record<string, any>;
type TermRow = { termo: string; peso: number; grupo_vocabulario_id: string; ativo: boolean };
type SegmentRow = { id: string; nome: string; grupo_vocabulario_id: string };

/** O PNCP recusou por excesso de consultas (HTTP 429) mesmo depois das novas tentativas. */
class PncpRateLimited extends Error {
  constructor() { super("O PNCP está limitando as consultas (HTTP 429). A coleta continua na próxima rodada; tente de novo em alguns minutos."); }
}

async function fetchPncpPage(page: number, dateFinal: string, modality: number) {
  const url = new URL(PNCP_OPEN_API);
  url.searchParams.set("dataFinal", dateFinal);
  url.searchParams.set("codigoModalidadeContratacao", String(modality));
  url.searchParams.set("pagina", String(page));
  url.searchParams.set("tamanhoPagina", String(PAGE_SIZE));
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (response.status === 204) return { data: [] as PncpRow[], totalPages: page, status: 204 };
      if (response.status === 429 || response.status >= 500) {
        if (attempt < 3) {
          // Respeita o Retry-After do PNCP quando ele vem; senão espera 2 s, 5 s e 10 s.
          const retryAfter = Number(response.headers.get("retry-after"));
          const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 20) * 1000 : [2000, 5000, 10000][attempt];
          await new Promise((resolve) => setTimeout(resolve, wait));
          continue;
        }
        if (response.status === 429) throw new PncpRateLimited();
      }
      if (!response.ok) throw new Error(`PNCP retornou HTTP ${response.status}.`);
      const body = await response.json();
      if (!Array.isArray(body.data)) throw new Error("A resposta pública do PNCP não contém a lista esperada em data[].");
      return { data: body.data as PncpRow[], totalPages: Number(body.totalPaginas || page), status: response.status };
    } catch (error) {
      if (error instanceof PncpRateLimited) throw error;
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 2000));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Falha ao consultar o PNCP.");
}

function toRow(item: PncpRow, scores: ReturnType<typeof scoreBySegment>, connectorId: string, withAnalysis: boolean, hasIdf: boolean, triage: TriageState | null = null) {
  const org = item.orgaoEntidade ?? {};
  const unit = item.unidadeOrgao ?? {};
  const key = String(item.numeroControlePNCP ?? "").trim();
  const { cnpj, year, sequence } = pncpIds(item);
  const uf = String(unit.ufSigla || "BR").toUpperCase().slice(0, 2);
  const municipality = String(unit.municipioNome || "");
  const controlKey = key || `${cnpj}-${year}-${sequence}`;
  const detailUrl = cnpj && sequence ? `https://pncp.gov.br/app/editais/${cnpj}/${year}/${sequence}` : null;
  const primary = scores[0];
  const object = String(item.objetoCompra || "").trim() || "Objeto não informado";
  const extra = String(item.informacaoComplementar || "").trim();
  const evidenceText = [object, extra].filter(Boolean).join("\n\n");
  const keep = Boolean(primary && (primary.score > 0 || primary.review));
  const bestTerms = keep ? primary.terms : [];
  const excerpt = evidenceText.slice(0, 450);
  const triageEvidence = keep && primary.reasons.includes("triagem_ia_contexto") && triage?.status === "feita"
    ? [{ termo: "Leitura por contexto (IA)", fonte: "objeto da contratação no PNCP", trecho: triage.motivo }] : [];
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
    segmento_principal_id: keep ? primary.segmentId : null,
    aderencia_percentual: primary?.score ?? 0,
    sinal_em_anexo: false,
    termos_encontrados: bestTerms,
    evidencias_json: [...bestTerms.map((term) => ({ termo: term, fonte: "objeto da contratação no PNCP", trecho: excerpt })), ...triageEvidence],
    modalidade: item.modalidadeNome ? String(item.modalidadeNome) : null,
    fonte_json: item,
    ...(withAnalysis ? { analise_json: analysisFor(scores, hasIdf, triage) } : {}),
  };
}

/** Resumo do avanço da varredura por modalidade, para a mensagem da coleta. */
function progress(cursors: Record<string, { next: number; total: number; done: boolean }>) {
  const read = MODALITIES.reduce((sum, m) => { const c = cursors[String(m)]; return sum + (c ? c.total - Math.max(0, c.next) : 0); }, 0);
  const known = MODALITIES.reduce((sum, m) => sum + (cursors[String(m)]?.total ?? 0), 0);
  const pending = MODALITIES.filter((m) => !cursors[String(m)]).length;
  return `Varredura: ${read} de ${known} páginas conhecidas${pending ? `, ${pending} modalidades ainda não iniciadas` : ""}`;
}

/**
 * Corte de gravação: só entra na base edital com aderência MAIOR OU IGUAL a este valor (score >= corte).
 * Padrão 50, decidido pelo Rafael em 22/11/2026 (grava score >= 50, descarta score < 50). Variável RADAR_CORTE_MINIMO na Vercel muda o valor sem novo deploy de código.
 */
export const MIN_STORED_SCORE = Math.max(0, Math.min(100, Number(process.env.RADAR_CORTE_MINIMO ?? 50) || 0));

export async function syncPncp(origin: "manual" | "agendada" = "manual", options: { freshSweep?: boolean } = {}) {
  const db = getSupabaseAdmin();
  const started = new Date().toISOString();
  const { data: connector, error: connectorError } = await db.from("conectores_fonte").select("id,total_coletado,config_json").eq("codigo", "pncp").maybeSingle();
  if (connectorError || !connector) throw new Error("O conector PNCP não está registrado. Execute primeiro supabase/schema.sql.");
  const { data: termRows, error: termError } = await db.from("mapa_termos").select("*").eq("ativo", true);
  if (termError) throw new Error("Não foi possível ler o mapa de termos do Supabase.");
  const { data: segmentRows, error: segmentError } = await db.from("segmentos").select("id,nome,grupo_vocabulario_id");
  if (segmentError || !segmentRows?.length) throw new Error("Não foi possível ler os segmentos do Supabase.");
  const storedIdfMap = (connector.config_json as Record<string, unknown> | null)?.idf;
  const idf: IdfMap = storedIdfMap && typeof storedIdfMap === "object" ? storedIdfMap as IdfMap : {};
  const hasIdf = Object.keys(idf).length > 0;
  const withAnalysis = await hasAnalysisColumn();
  // A triagem por contexto precisa da coluna analise_json (fila de pendentes e veredito) e da chave do Claude.
  // Motor neuro-simbólico (porta de entrada): precisa da coluna analise_json e de um provedor semântico.
  const neuroOn = withAnalysis && neuroEnabled();
  const triageOn = !neuroOn && withAnalysis && triageEnabled();

  const { data: run, error: runError } = await db.from("sync_runs").insert({ conector_id: connector.id, origem: origin, status: "executando", iniciada_em: started }).select("id").single();
  if (runError) {
    // Índice único: só uma coleta "executando" por conector. Clique em Sincronizar durante a coleta semanal cai aqui.
    if (runError.code === "23505") throw new Error("Já existe uma coleta em andamento. Aguarde ela terminar (cerca de 4 minutos por lote) e tente de novo.");
    throw new Error("Não foi possível iniciar o registro da sincronização. Verifique se supabase/schema.sql foi aplicado.");
  }

  let received = 0;
  let newCount = 0;
  try {
    const config = connector.config_json ?? {};
    const scanDay = new Date().toISOString().slice(0, 10);
    // Varredura completa de todas as páginas de todas as modalidades, dividida em rodadas.
    // Antes o ponto de parada era zerado a cada dia: como o PNCP limita as consultas, a varredura
    // nunca chegava ao fim e as modalidades depois do Pregão eletrônico nem eram lidas.
    // Agora cada rodada continua de onde a anterior parou, até terminar; só então começa outra.
    const sweepStarted = typeof config.sweep_started === "string" ? config.sweep_started : null;
    const sweepAgeDays = sweepStarted ? (Date.now() - Date.parse(sweepStarted)) / 86400000 : Infinity;
    const resume = !options.freshSweep && Boolean(config.cursors) && !config.scan_complete && config.horizon_days === SEARCH_HORIZON_DAYS && typeof config.sweep_date_final === "string" && sweepAgeDays < SWEEP_MAX_DAYS;
    const horizon = new Date();
    horizon.setUTCDate(horizon.getUTCDate() + SEARCH_HORIZON_DAYS);
    // A data-limite fica fixa durante a varredura, para as páginas não mudarem de lugar entre as rodadas.
    const dateFinal: string = resume ? config.sweep_date_final : pncpDate(horizon);
    const sweepStart: string = resume && sweepStarted ? sweepStarted : started;
    const cursors: Record<string, { next: number; total: number; done: boolean }> = resume ? { ...config.cursors } : {};
    const fetchDeadline = Date.now() + (neuroOn ? FETCH_BUDGET_NEURO_MS : triageOn ? FETCH_BUDGET_WITH_TRIAGE_MS : FETCH_BUDGET_MS);
    const collected: PncpRow[] = [];
    const capOn = neuroOn && semanticProvider() === "claude";
    let gated = 0;
    const tally = (rows: PncpRow[]) => {
      if (!capOn) return;
      for (const row of rows) {
        const closes = parsePncpDate(row.dataEncerramentoProposta, true);
        if (closes && Date.parse(closes) > Date.now() && passesHealthGate([row.objetoCompra, row.informacaoComplementar].filter(Boolean).join(" "))) gated += 1;
      }
    };
    const timeLeft = () => Date.now() < fetchDeadline && !(capOn && gated >= NEURO_CAP);
    let pagesRead = 0;
    let rateLimited = false;
    try {
    for (const modality of MODALITIES) {
      const key = String(modality);
      if (cursors[key]?.done) continue;
      if (!timeLeft()) break;
      let cursor = cursors[key];
      if (!cursor) {
        const first = await fetchPncpPage(1, dateFinal, modality);
        pagesRead += 1;
        const total = Math.max(1, first.totalPages);
        if (total === 1) {
          collected.push(...first.data);
          tally(first.data);
          cursors[key] = { next: 0, total, done: true };
          continue;
        }
        cursor = { next: total, total, done: false };
        cursors[key] = cursor;
      }
      // O PNCP lista as publicações mais antigas primeiro; a leitura começa pela última página para priorizar as novas.
      while (cursor.next >= 1 && timeLeft()) {
        const pages = Array.from({ length: Math.min(PARALLEL_PAGES, cursor.next) }, (_, i) => cursor!.next - i);
        const results = await Promise.all(pages.map((page) => fetchPncpPage(page, dateFinal, modality)));
        for (const result of results) { collected.push(...result.data); tally(result.data); }
        pagesRead += pages.length;
        cursor.next -= pages.length;
        await new Promise((resolve) => setTimeout(resolve, PAGE_PAUSE_MS));
      }
      cursor.done = cursor.next < 1;
      cursors[key] = cursor;
    }
    } catch (error) {
      // Limite do PNCP: guarda o que já veio e o ponto de parada; a próxima rodada continua dali.
      if (!(error instanceof PncpRateLimited)) throw error;
      if (!collected.length) throw error;
      rateLimited = true;
    }
    const scanComplete = MODALITIES.every((modality) => cursors[String(modality)]?.done);
    received = collected.length;

    const now = Date.now();
    const uniqueItems = new Map<string, PncpRow>();
    for (const item of collected) {
      if (item.numeroControlePNCP) uniqueItems.set(String(item.numeroControlePNCP), item);
    }
    // Entra na base: (1) edital com âncora; (2) edital da área da saúde sem âncora que a leitura por contexto
    // da IA confirmar. Palavra solta não basta. O filtro de saúde só decide o que vale mandar para a IA.
    const candidates = Array.from(uniqueItems.values()).map((item) => {
      const text = [item.objetoCompra, item.informacaoComplementar].filter(Boolean).join(" ");
      const scores = scoreBySegment(text, termRows ?? [], segmentRows, idf);
      const byRules = worthKeeping(scores);
      return { item, scores, byRules, probe: toRow(item, scores, connector.id, false, hasIdf), text };
    }).filter(({ probe, byRules, text }) => (neuroOn ? neuroPrefilter(text, byRules) : byRules || (triageOn && passesHealthGate(text))) && probe.data_encerramento && Date.parse(probe.data_encerramento) > now && probe.chave_unica.length > 5);

    const keys = candidates.map(({ probe }) => probe.chave_unica);
    const priorStatuses = new Map<string, string>();
    const priorIds = new Map<string, string>();
    const priorTriage = new Map<string, TriageState>();
    const priorVerdicts = new Map<string, SemanticVerdict>();
    if (keys.length) {
      for (let offset = 0; offset < keys.length; offset += 300) {
        const batch = keys.slice(offset, offset + 300);
        const { data: existing, error: existingError } = await db.from("licitacoes").select(withAnalysis ? "id,chave_unica,status_triagem,analise_json" : "id,chave_unica,status_triagem").in("chave_unica", batch);
        if (existingError) throw new Error("Não foi possível conferir licitações existentes. A execução pode ser repetida.");
        for (const row of (existing ?? []) as unknown as Array<{ id: string; chave_unica: string; status_triagem: string; analise_json?: unknown }>) {
          priorStatuses.set(row.chave_unica, row.status_triagem);
          priorIds.set(row.chave_unica, row.id);
          const state = triageStateOf(row.analise_json);
          if (state) priorTriage.set(row.chave_unica, state);
          const verdict = storedVerdict(row.analise_json);
          if (verdict) priorVerdicts.set(row.chave_unica, verdict);
        }
      }
    }
    // Sem âncora: reaproveita o veredito já dado; os demais vão para a IA agora. Fica de fora o que ela
    // não confirmar ou o que não couber no tempo (a próxima varredura lê de novo).
    const toJudge = neuroOn ? [] : candidates.filter(({ byRules, probe }) => !byRules && !priorTriage.has(probe.chave_unica));
    const judged = toJudge.length ? await triageByContext(toJudge.map(({ probe, text }) => ({ id: probe.chave_unica, text })), TRIAGE_BUDGET_MS) : null;
    type Normalized = { item: PncpRow; scores: ReturnType<typeof scoreBySegment>; byRules: boolean; row: Omit<ReturnType<typeof toRow>, "analise_json"> & { analise_json?: unknown }; neuro?: NeuroResult };
    const neuro = neuroOn
      ? await neuroClassify(candidates.map(({ item, probe, text }) => ({ key: probe.chave_unica, text, ...pncpIds(item) })), (termRows ?? []) as never, segmentRows.map((segment) => segment.id), NEURO_BUDGET_MS, priorVerdicts)
      : null;
    const neuroItems: Normalized[] = neuro ? candidates.flatMap(({ item, scores, byRules, probe }): Normalized[] => {
      const result = neuro.results.get(probe.chave_unica);
      // Sem julgamento no tempo: não entra. Palavra solta do Mapa de termos não basta (ex.: "NUTRIÇÃO PARENTERAL"
      // puxava a compra da própria nutrição, que a SisnacMed não vende).
      if (!result) return [];
      const best = result.best;
      // Entrada pela decisão do juiz e do motor (relevante ou revisar) e pelo corte de gravação (>= 50).
      if (!best || best.decisao === "descartar" || best.score_final < MIN_STORED_SCORE) return [];
      const adapted = neuroScores(result.evaluations);
      const base = toRow(item, adapted, connector.id, false, hasIdf);
      const semanticEvidence = result.verdict.motivo ? [{ termo: "Leitura semântica (IA)", fonte: result.items.length ? "objeto e itens da contratação no PNCP" : "objeto da contratação no PNCP", trecho: result.verdict.motivo }] : [];
      const row = { ...base, evidencias_json: [...semanticEvidence, ...base.evidencias_json], analise_json: neuroAnalysis(result, neuro.provider) };
      return [{ item, scores: adapted, byRules: best.ancoras_match.length > 0, row, neuro: result }];
    }) : [];
    const normalizedItems: Normalized[] = neuro ? neuroItems : candidates.flatMap(({ item, scores, byRules, probe }): Normalized[] => {
      const verdict = judged?.verdicts.get(probe.chave_unica);
      const state: TriageState | null = priorTriage.get(probe.chave_unica) ?? (verdict ? recordFor(verdict) : null);
      const record = triageRecordOf({ triagem_ia: state });
      if (!byRules && !(record && triageScore(record) > 0)) return [];
      const merged = mergeTriage(scores, record);
      if (!byRules && !(merged[0]?.score > 0)) return [];
      // Corte de gravação explícito: score >= RADAR_CORTE_MINIMO.
      if ((merged[0]?.score ?? 0) < MIN_STORED_SCORE) return [];
      return [{ item, scores: merged, byRules, row: toRow(item, merged, connector.id, withAnalysis, hasIdf, state) }];
    });
    newCount = normalizedItems.filter(({ row }) => !priorStatuses.has(row.chave_unica)).length;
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
    const neuroSaved = normalizedItems.flatMap(({ row, neuro: result }) => {
      const id = saved.find((savedRow) => savedRow.chave_unica === row.chave_unica)?.id;
      return id && result ? [{ id, key: row.chave_unica, objeto: row.objeto, result }] : [];
    });
    const details = neuroOn ? await persistNeuroDetails(db, neuroSaved) : null;

    const byRulesCount = normalizedItems.filter((entry) => entry.byRules).length;
    const forTriage = normalizedItems.length - byRulesCount;
    const sentToAi = toJudge.length;
    const finished = new Date().toISOString();
    await db.from("conectores_fonte").update({ status: "conectado", ativo: true, ultima_sincronizacao: finished, total_coletado: Number(connector.total_coletado || 0) + newCount, ultima_mensagem: null, config_json: { ...config, scan_day: scanDay, horizon_days: SEARCH_HORIZON_DAYS, modalities: MODALITIES, cursors, scan_complete: scanComplete, sweep_started: sweepStart, sweep_date_final: dateFinal, ultima_rodada: { motor: neuroOn ? NEURO_VERSION : "regras-v3", neuro: neuro ? { provedor: neuro.provider, ...neuro.stats, gravados: neuroSaved.length, detalhes: details } : null, recebidos: received, unicos: uniqueItems.size, com_ancora: byRulesCount, enviados_ia: sentToAi, confirmados_ia: forTriage, novos: newCount, paginas: pagesRead } } }).eq("id", connector.id);
    await db.from("sync_runs").update({ status: "concluida", itens_recebidos: received, itens_novos: newCount, concluida_em: finished, mensagem: neuro ? `Motor neuro-simbólico (${neuro.provider}): ${received} retornados em ${pagesRead} páginas; ${candidates.length} candidatos lidos pela peneira (${neuro.stats.lidos} novos, ${neuro.stats.reaproveitados} já julgados antes, ${neuro.stats.peneira_passou} passaram para o juiz ${neuro.stats.juiz.modelo}: ${neuro.stats.juiz.compra} compra, ${neuro.stats.juiz.talvez} talvez, ${neuro.stats.juiz.nao} não, ${neuro.stats.juiz.sem_julgamento} sem julgamento; ${neuro.stats.com_itens} com os itens lidos${neuro.stats.sem_leitura ? ", " + neuro.stats.sem_leitura + " sem leitura" + (neuro.stats.erro ? " (erro da IA: " + neuro.stats.erro + ")" : " no tempo") : ""}); ${normalizedItems.length} gravados (juiz confirmou e nota >= ${MIN_STORED_SCORE}); ${newCount} novos. ${progress(cursors)}. ${rateLimited ? "PNCP limitou as consultas; a varredura continua na próxima rodada" : scanComplete ? "Varredura completa concluída; a próxima rodada começa outra" : "A varredura continua na próxima rodada"}. Encerramento até ${dateFinal}.` : `${received} retornados em ${pagesRead} páginas; ${byRulesCount} com âncora do Mapa de termos e prazo aberto${sentToAi ? ", " + forTriage + " de " + sentToAi + " da área da saúde sem âncora confirmados pela leitura por contexto da IA" : ""}, gravados; ${newCount} novos. ${progress(cursors)}. ${rateLimited ? "PNCP limitou as consultas; a varredura continua na próxima rodada" : scanComplete ? "Varredura completa concluída; a próxima rodada começa outra" : "A varredura continua na próxima rodada"}. Encerramento até ${dateFinal}.` }).eq("id", run.id);
    return { runId: run.id, received, newCount, saved: rows.length, pagesRead, finishedAt: finished, scanComplete };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha inesperada na sincronização PNCP.";
    const finished = new Date().toISOString();
    await db.from("conectores_fonte").update({ status: "erro", ativo: false, ultima_mensagem: message.slice(0, 500) }).eq("id", connector.id);
    await db.from("sync_runs").update({ status: "erro", itens_recebidos: received, itens_novos: newCount, concluida_em: finished, mensagem: message.slice(0, 500) }).eq("id", run.id);
    throw error;
  }
}
