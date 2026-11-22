"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, FileText, RefreshCw, Search, Send } from "lucide-react";
import { ApiError } from "@/components/multi-select";
import { SegmentBadge } from "@/components/segment-badge";
import { PdfViewer, type PdfViewerHandle, type SearchHit } from "@/components/pdf-viewer";
import { SEGMENTS, TRIAGE_STATUSES } from "@/lib/shared/constants";

type Source = Record<string, any>;
type Opportunity = { id: string; numero_edital: string; orgao: string; uf: string; regiao: string; municipio: string; objeto: string; valor_estimado: number | null; data_abertura: string | null; data_encerramento: string; url_edital: string | null; segmento_principal_id: string | null; aderencia_percentual: number; termos_encontrados: string[] | null; evidencias_json: unknown; status_triagem: string; motivo_descarte?: string | null; created_at: string; chave_unica: string; fonte_json: Source | null };
type Document = { id: string; documento_nome: string; url_origem: string; status_processamento: string; paginas: number | null; mensagem_erro: string | null };
type Segment = { segmento_id: string; aderencia_percentual: number; segmentos: { nome: string; cor_hex: string | null } | null };
type Payload = { opportunity: Opportunity; documents: Document[]; segments: Segment[] };
type Citation = { document?: string; page?: number | null; excerpt?: string; chunkId?: string };
type PncpFile = { seq: number; name: string; type: string | null; publishedAt: string | null };

const STATUS_HINT: Record<string, string> = { nova: "Ainda não avaliado", em_analise: "Alguém está avaliando", aprovada: "A SisnacMed vai participar", descartada: "Fora do interesse; pede motivo" };
const REASONS = ["Fora do portfólio", "Prazo curto", "Valor baixo", "Exigência técnica", "Outro"];

const pncpDate = (value?: string | null) => {
  if (!value) return "Não informado";
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!match) return "Não informado";
  return `${match[3]}/${match[2]}/${match[1]}${match[4] ? ` às ${match[4]}:${match[5]}` : ""}`;
};
const daysLeft = (value?: string | null) => { const time = value ? Date.parse(value) : NaN; return Number.isNaN(time) ? null : Math.ceil((time - Date.now()) / 86400000); };
const money = (value: number | null | undefined) => value == null || value <= 1 ? "Não informado" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
function jsonArray(value: unknown): Array<Record<string, unknown>> { if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null); if (typeof value === "string") { try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? parsed.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null) : []; } catch { return []; } } return []; }

export default function OpportunityDetailPage() {
  const params = useParams<{ id: string }>(); const id = params.id;
  const [payload, setPayload] = useState<Payload | null>(null); const [error, setError] = useState(""); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(""); const [notice, setNotice] = useState(""); const [question, setQuestion] = useState(""); const [answer, setAnswer] = useState(""); const [citations, setCitations] = useState<Citation[]>([]); const [revision, setRevision] = useState(0); const [hits, setHits] = useState<SearchHit[] | null>(null); const [searched, setSearched] = useState("");
  const [files, setFiles] = useState<PncpFile[] | null>(null); const [filesError, setFilesError] = useState(""); const [activeFile, setActiveFile] = useState<number | null>(null); const [discarding, setDiscarding] = useState(false);
  const viewer = useRef<PdfViewerHandle>(null);

  const load = useCallback(async () => { setLoading(true); setError(""); try { const response = await fetch(`/api/opportunities/${encodeURIComponent(id)}`, { cache: "no-store" }); const body = await response.json(); if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`); setPayload(body as Payload); } catch (cause) { setPayload(null); setError(cause instanceof Error ? cause.message : "Erro ao consultar o edital."); } finally { setLoading(false); } }, [id]);
  useEffect(() => { void load(); }, [load, revision]);
  useEffect(() => {
    let alive = true; setFiles(null); setFilesError("");
    fetch(`/api/opportunities/${encodeURIComponent(id)}/files`).then(async (response) => { const body = await response.json(); if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`); return body.files as PncpFile[]; })
      .then((list) => { if (!alive) return; setFiles(list); const main = list.find((file) => /edital/i.test(`${file.type} ${file.name}`)) ?? list[0]; setActiveFile(main ? main.seq : null); })
      .catch((cause) => { if (alive) { setFiles([]); setFilesError(cause instanceof Error ? cause.message : "Não foi possível listar os arquivos."); } });
    return () => { alive = false; };
  }, [id]);

  async function updateStatus(status: string, motivo = "") {
    if (status === "descartada" && !motivo) { setDiscarding(true); return; }
    setBusy("status"); setNotice(""); setDiscarding(false);
    try { const response = await fetch(`/api/opportunities/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status, motivo }) }); const body = await response.json(); if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`); setPayload((current) => current ? { ...current, opportunity: { ...current.opportunity, status_triagem: body.data.status_triagem, motivo_descarte: body.data.motivo_descarte } } : current); setNotice("Status atualizado."); }
    catch (cause) { setNotice(cause instanceof Error ? cause.message : "Não foi possível atualizar o status."); } finally { setBusy(""); }
  }
  async function processDocuments() { setBusy("documents"); setNotice(""); try { const response = await fetch(`/api/opportunities/${encodeURIComponent(id)}/documents`, { method: "POST" }); const body = await response.json(); if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`); setNotice(`Processamento concluído: ${body.found ?? 0} anexos encontrados, ${body.processed ?? 0} processados, ${body.skipped ?? 0} ignorados, ${body.pages ?? 0} páginas.`); setRevision((n) => n + 1); } catch (cause) { setNotice(cause instanceof Error ? cause.message : "Não foi possível processar os anexos."); } finally { setBusy(""); } }
  function searchDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const term = question.trim(); if (term.length < 2) return;
    const result = viewer.current?.search(term) ?? null;
    setSearched(term); setHits(result);
    if (result?.length) viewer.current?.jumpTo({ page: result[0].page, text: result[0].text });
  }
  async function ask() { setBusy("ask"); setAnswer(""); setCitations([]); setNotice(""); try { const response = await fetch(`/api/opportunities/${encodeURIComponent(id)}/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question }) }); const body = await response.json(); if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`); setAnswer(typeof body.answer === "string" ? body.answer : ""); setCitations(Array.isArray(body.citations) ? body.citations as Citation[] : []); } catch (cause) { setNotice(cause instanceof Error ? cause.message : "Não foi possível consultar os anexos."); } finally { setBusy(""); } }

  const opportunity = payload?.opportunity;
  const source: Source = opportunity?.fonte_json ?? {};
  const evidence = useMemo(() => opportunity ? jsonArray(opportunity.evidencias_json) : [], [opportunity]);
  const evidenceTexts = useMemo(() => evidence.map((item) => String(item.trecho || "")).filter((text) => text.length > 12), [evidence]);
  const terms = useMemo(() => opportunity?.termos_encontrados ?? [], [opportunity]);
  const segment = SEGMENTS.find((item) => item.id === opportunity?.segmento_principal_id);
  const left = daysLeft(source.dataEncerramentoProposta ? `${source.dataEncerramentoProposta}-03:00` : opportunity?.data_encerramento);
  const file = files?.find((item) => item.seq === activeFile) ?? null;

  return <div className="page-content">
    <Link href="/oportunidades" className="back-link"><ArrowLeft size={13}/> Voltar às oportunidades</Link>
    {error ? <ApiError message={error} onRetry={() => setRevision((n) => n + 1)}/> : !opportunity ? <div className="card loading">{loading ? "Carregando detalhes…" : "Oportunidade indisponível."}</div> : <>
      <article className="card edital-head" style={{ "--segment-color": segment?.color ?? "var(--line)" } as React.CSSProperties}>
        <div className="edital-chips"><SegmentBadge segmentId={opportunity.segmento_principal_id}/>{source.modalidadeNome && <span className="chip-dark">{source.modalidadeNome}</span>}{source.usuarioNome && <span className="chip-soft" title="Sistema de compras usado pelo órgão">{source.usuarioNome}</span>}</div>
        <h1 className="edital-org">{opportunity.orgao || "Órgão não informado"}</h1>
        <div className="edital-line">{source.modalidadeNome || "Edital"} {opportunity.numero_edital} · {[opportunity.municipio, opportunity.uf].filter(Boolean).join("/")}</div>
        {source.unidadeOrgao?.nomeUnidade && <div className="edital-line">Unidade compradora: <strong>{source.unidadeOrgao.nomeUnidade}</strong></div>}
        <div className="edital-label">Objeto</div><p className="edital-object">{opportunity.objeto || "Objeto não informado"}</p>
        <dl className="edital-facts">
          <div><dt>Encerramento das propostas</dt><dd className={left != null && left <= 3 ? "urgent" : ""}>{source.dataEncerramentoProposta ? pncpDate(source.dataEncerramentoProposta) : pncpDate(opportunity.data_encerramento)}{left != null ? ` · ${left <= 0 ? "hoje" : `D+${left}`}` : ""}</dd></div>
          <div><dt>Início das propostas</dt><dd>{pncpDate(source.dataAberturaProposta)}</dd></div>
          <div><dt>Publicação no PNCP</dt><dd>{pncpDate(source.dataPublicacaoPncp)}</dd></div>
          <div><dt>Valor estimado</dt><dd>{money(opportunity.valor_estimado)}</dd></div>
          <div><dt>Modo de disputa</dt><dd>{source.modoDisputaNome || "Não informado"}</dd></div>
          <div><dt>Situação no PNCP</dt><dd>{source.situacaoCompraNome || "Não informado"}</dd></div>
          <div><dt>Processo</dt><dd>{source.processo || "Não informado"}</dd></div>
          <div><dt>Amparo legal</dt><dd>{source.amparoLegal?.nome || "Não informado"}</dd></div>
          <div><dt>Registro de preços</dt><dd>{source.srp == null ? "Não informado" : source.srp ? "Sim" : "Não"}</dd></div>
          <div><dt>Aderência no Radar</dt><dd>{opportunity.aderencia_percentual ?? 0}%</dd></div>
        </dl>
        <div className="edital-label">Status deste edital</div>
        <div className="triage-options" role="radiogroup" aria-label="Status de triagem">{TRIAGE_STATUSES.map((item) => <button type="button" role="radio" aria-checked={opportunity.status_triagem === item.id} key={item.id} className={`triage-option ${item.id}`} disabled={busy === "status"} onClick={() => void updateStatus(item.id)}><strong>{item.label}</strong><span>{STATUS_HINT[item.id]}</span></button>)}</div>
        {discarding && <div className="triage-reasons"><span>Motivo do descarte:</span>{REASONS.map((reason) => <button type="button" className="chip-soft" key={reason} onClick={() => void updateStatus("descartada", reason)}>{reason}</button>)}<button type="button" className="button button-small" onClick={() => setDiscarding(false)}>Cancelar</button></div>}
        {opportunity.status_triagem === "descartada" && opportunity.motivo_descarte && <p className="card-note">Motivo registrado: {opportunity.motivo_descarte}</p>}
        <div className="edital-label">Arquivos publicados no PNCP</div>
        {files === null ? <p className="card-note">Consultando o PNCP…</p> : files.length === 0 ? <p className="card-note">{filesError || "O PNCP não lista arquivos para esta compra."}</p> :
          <div className="file-list">{files.map((item) => <div className={`file-row ${item.seq === activeFile ? "active" : ""}`} key={item.seq}><FileText size={16}/><div><strong>{item.name}</strong><span>{[item.type, item.publishedAt ? `publicado em ${pncpDate(item.publishedAt).slice(0, 10)}` : null].filter(Boolean).join(" · ")}</span></div><button type="button" className="button button-small" onClick={() => { setActiveFile(item.seq); viewer.current?.jumpTo({ page: 1 }); }}>Ver documento</button><a className="button button-small" href={`/api/opportunities/${encodeURIComponent(id)}/files/${item.seq}?download=1`}>Baixar</a></div>)}</div>}
      </article>

      <div className="detail-grid">
        <section className="card side-panel"><h3>Evidência</h3><p>Por que esta licitação entrou no Radar.</p>
          {terms.length ? <div className="term-tags">{terms.map((term) => <span className="term-tag" key={term}>{term}</span>)}</div> : <p className="card-note">Nenhum termo do vocabulário foi encontrado.</p>}
          {evidence.length ? <div className="evidence-list">{evidence.map((item, index) => <button type="button" className="evidence-item" key={`${String(item.termo)}-${index}`} onClick={() => viewer.current?.jumpTo({ page: Number(item.pagina) || null, text: String(item.trecho || "") })}><div className="evidence-term">{String(item.termo || "Evidência")}{item.fonte ? ` · ${String(item.fonte)}` : ""}{item.pagina ? ` · página ${String(item.pagina)}` : ""}</div><div className="evidence-text">{String(item.trecho || "Trecho não informado")}</div></button>)}</div> : null}
          {payload?.segments.length ? <div className="term-list">{payload.segments.map((entry) => <div className="term-chip" key={entry.segmento_id}><SegmentBadge segmentId={entry.segmento_id}/><strong>{entry.aderencia_percentual}%</strong></div>)}</div> : null}
        </section>
        <section className="card side-panel"><div className="terms-card-head"><div><h3>Busca de termos no edital</h3><p>Digite um termo. O Radar procura no documento aberto, marca cada ocorrência e lista as páginas.</p></div><button className="button button-small" onClick={() => void processDocuments()} disabled={Boolean(busy)} title="Lê os anexos do PNCP para permitir perguntas"><RefreshCw size={12}/> Ler anexos</button></div>
          <form className="chat-form" onSubmit={searchDocument}><input className="input" maxLength={1200} aria-label="Termo para buscar no edital" placeholder="Ex.: prazo de entrega, garantia, amostra" value={question} onChange={(event) => setQuestion(event.target.value)}/><button className="button button-primary" type="submit" disabled={question.trim().length < 2} aria-label="Buscar no documento"><Search size={13}/> Buscar</button></form>
          <div className="search-results" aria-live="polite">
            {hits === null && searched ? <div className="callout">O documento ainda não terminou de carregar. Tente de novo em instantes.</div> : null}
            {hits && <div className="search-count"><b>{hits.length >= 200 ? "200+" : hits.length}</b> {hits.length === 1 ? "ocorrência" : "ocorrências"} de “{searched}” no documento aberto{hits.length ? " · clique para ir ao trecho" : ""}</div>}
            {hits?.slice(0, 50).map((hit, index) => <button type="button" className="evidence-item" key={`${hit.page}-${index}`} onClick={() => viewer.current?.jumpTo({ page: hit.page, text: hit.text })}><div className="evidence-term">Página {hit.page}</div><div className="evidence-text">{hit.snippet}</div></button>)}
            {hits && hits.length > 50 && <p className="card-note">Mostrando as 50 primeiras. Todas estão marcadas no documento.</p>}
          </div>
          <details className="ask-ai"><summary>Perguntar aos anexos com IA</summary>
            <p className="card-note">Usa os anexos lidos pelo botão “Ler anexos”. A resposta cita o trecho de origem.</p>
            <div className="chat-messages" aria-live="polite">{answer && <div className="chat-message assistant">{answer}</div>}{citations.map((citation, index) => <button type="button" className="evidence-item" key={citation.chunkId || index} onClick={() => viewer.current?.jumpTo({ page: citation.page ?? null, text: citation.excerpt ?? null })}><div className="evidence-term">{citation.document || "Documento"}{citation.page != null ? ` · página ${citation.page}` : ""} · ver no documento</div><div className="evidence-text">“{citation.excerpt || "Trecho não retornado"}”</div></button>)}{answer && citations.length === 0 && <div className="callout">A resposta não veio acompanhada de trechos verificáveis.</div>}</div>
            <button className="button" type="button" onClick={() => void ask()} disabled={busy === "ask" || question.trim().length < 3}><Send size={13}/> {busy === "ask" ? "Consultando…" : "Perguntar"}</button>
          </details>
          {payload?.documents.length ? <p className="card-note">{payload.documents.length} anexo(s) lido(s) · {payload.documents.reduce((sum, doc) => sum + (doc.paginas ?? 0), 0)} páginas</p> : null}
        </section>
      </div>
      {notice && <div className={/atualizado|concluído/i.test(notice) ? "success-banner" : "error-banner"} role="status">{notice}</div>}

      {file ? <PdfViewer ref={viewer} key={file.seq} src={`/api/opportunities/${encodeURIComponent(id)}/files/${file.seq}`} downloadHref={`/api/opportunities/${encodeURIComponent(id)}/files/${file.seq}?download=1`} title={`${file.name} · ${opportunity.orgao}`} terms={terms} evidence={evidenceTexts}/>
        : files && <div className="card empty-state"><strong>Documento indisponível</strong><p>{filesError || "O PNCP não publicou arquivos para esta compra."}</p></div>}
    </>}
  </div>;
}
