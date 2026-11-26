"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { FormEvent, KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PdfViewer, type PdfViewerHandle } from "@/components/pdf-viewer";
import { cleanEvidence } from "@/lib/shared/evidence-display";
import { Err, REASONS, ST, ST_KEYS, brl, catOf, cv, days, fmtTs, setTriage, useRadar } from "@/lib/client/radar";

type Source = Record<string, any>;
type Opportunity = { id: string; numero_edital: string; orgao: string; uf: string; municipio: string; objeto: string; valor_estimado: number | null; data_encerramento: string; segmento_principal_id: string | null; aderencia_percentual: number; termos_encontrados: string[] | null; evidencias_json: unknown; status_triagem: string; motivo_descarte?: string | null; triagem_atualizada_em?: string | null; fonte_json: Source | null };
type Doc = { id: string; documento_nome: string; paginas: number | null; has_file?: boolean; url_origem?: string | null };
/** Documento exibível: arquivo guardado no Radar (doc) ou publicado no PNCP (pncp). */
type View = { key: string; name: string; meta: string; src: string; download: string; fallback: string | null };
type Payload = { opportunity: Opportunity; documents: Doc[]; vocabulary?: Array<{ termo: string; grupo: string }> };
type Citation = { document?: string; page?: number | null; endPage?: number | null; excerpt?: string };
/** Uma troca da conversa sobre o edital: pergunta do usuário e resposta do Claude. */
type Turn = { question: string; label: string; answer: string; citations: Citation[]; meta?: string; pending?: boolean; failed?: boolean };
type PncpFile = { seq: number; name: string; type: string | null; publishedAt: string | null };

const DEST: Record<string, string> = { nova: "Fica na coluna Novas da Triagem", em_analise: "Vai para a coluna Em análise", aprovada: "Vai para a coluna Aprovadas", descartada: "Vai para a coluna Descartadas" };
const pncpDate = (value?: string | null) => { if (!value) return "Não informado"; const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/); return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` às ${m[4]}:${m[5]}` : ""}` : "Não informado"; };
const norm = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
function jsonArray(value: unknown): Array<Record<string, unknown>> { const parse = (v: unknown) => Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null) : []; if (typeof value === "string") { try { return parse(JSON.parse(value)); } catch { return []; } } return parse(value); }
/** Endereço da compra na API do PNCP a partir do número de controle (ex.: 01602022000194-1-000432/2026). */
function pncpBaseOf(o?: { fonte_json?: Source | null } | null) { const m = String(o?.fonte_json?.numeroControlePNCP || "").match(/^(\d{14})-\d-(\d+)\/(\d{4})$/); return m ? `https://pncp.gov.br/pncp-api/v1/orgaos/${m[1]}/compras/${m[3]}/${Number(m[2])}` : null; }
async function pncpBase(id: string) { const r = await fetch(`/api/opportunities/${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null); if (!r?.ok) return null; const b = await r.json().catch(() => null); return pncpBaseOf(b?.opportunity); }
function parseFiles(body: unknown): PncpFile[] { const items: Array<Record<string, any>> = Array.isArray(body) ? body : Array.isArray((body as { data?: unknown })?.data) ? (body as { data: Array<Record<string, any>> }).data : []; return items.filter((x) => x.statusAtivo !== false).map((x, i) => ({ seq: Number(x.sequencialDocumento ?? i + 1), name: String(x.titulo || x.nomeArquivo || x.tipoDocumentoNome || `Arquivo ${i + 1}`).slice(0, 240), type: x.tipoDocumentoNome ? String(x.tipoDocumentoNome) : null, publishedAt: x.dataPublicacaoPncp ? String(x.dataPublicacaoPncp) : null })).filter((f) => Number.isInteger(f.seq) && f.seq > 0); }
const DOC = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/></svg>;

function Ring({ v }: { v: number }) {
  const r = 50, c = 2 * Math.PI * r;
  return <div className="ring"><svg width="116" height="116" viewBox="0 0 116 116"><circle cx="58" cy="58" r={r} fill="none" stroke="var(--wash)" strokeWidth="9"/><circle cx="58" cy="58" r={r} fill="none" stroke="var(--crit)" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${c * v / 100} ${c}`}/></svg><div className="v"><div>{v}%<small>NO EDITAL</small></div></div></div>;
}

export default function EditalPage() {
  const { id } = useParams<{ id: string }>();
  const { patchRow } = useRadar();
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState(""); const [loading, setLoading] = useState(true); const [rev, setRev] = useState(0);
  const [files, setFiles] = useState<PncpFile[] | null>(null); const [filesError, setFilesError] = useState(""); const [active, setActive] = useState<string | null>(null);
  const [busy, setBusy] = useState(""); const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null); const [moved, setMoved] = useState(false);
  const [q, setQ] = useState(""); const [turns, setTurns] = useState<Turn[]>([]);
  const chatEnd = useRef<HTMLDivElement>(null);
  const [direct, setDirect] = useState<string | null>(null);
  const [counter, setCounter] = useState<((term: string) => number) | null>(null);
  const viewer = useRef<PdfViewerHandle>(null);
  const mirror = useRef<HTMLDivElement>(null);

  const load = useCallback(async (silent = false) => { if (!silent) { setLoading(true); setError(""); } try { const r = await fetch(`/api/opportunities/${encodeURIComponent(id)}`, { cache: "no-store" }); const b = await r.json(); if (!r.ok || b.error) throw new Error(b.error || `Falha HTTP ${r.status}`); setPayload(b as Payload); } catch (e) { if (silent) return; setPayload(null); setError(e instanceof Error ? e.message : "Erro ao consultar o edital."); } finally { if (!silent) setLoading(false); } }, [id]);
  // Volta para a aba ou passa 60 s: relê o edital e o vocabulário, para um termo novo do Mapa de termos já aparecer marcado.
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible") void load(true); };
    const timer = window.setInterval(again, 60000);
    document.addEventListener("visibilitychange", again); window.addEventListener("focus", again);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", again); window.removeEventListener("focus", again); };
  }, [load]);
  useEffect(() => { void load(); }, [load, rev]);
  useEffect(() => {
    let alive = true; setFiles(null); setFilesError("");
    fetch(`/api/opportunities/${encodeURIComponent(id)}/files`, { signal: AbortSignal.timeout(45000) }).then(async (r) => { const b = await r.json(); if (!r.ok || b.error) throw new Error(b.error || `Falha HTTP ${r.status}`); return b.files as PncpFile[]; })
      // Plano B: o servidor não alcançou o PNCP; o navegador (no Brasil) consulta a lista direto.
      .catch(async (serverError) => { const base = await pncpBase(id); if (!base) throw serverError; const r = await fetch(`${base}/arquivos`, { signal: AbortSignal.timeout(30000) }).catch(() => null); if (!r?.ok) throw serverError; setDirect(base); return parseFiles(await r.json()); })
      .then((list) => { if (!alive) return; setFiles(list); const main = list.find((f) => /edital/i.test(`${f.type} ${f.name}`)) ?? list[0]; setActive((cur) => cur ?? (main ? `pncp:${main.seq}` : null)); })
      .catch((e) => { if (alive) { setFiles([]); setFilesError(e instanceof Error && e.name === "TimeoutError" ? "O PNCP demorou mais de 45 segundos para responder." : e instanceof Error ? e.message : "Não foi possível listar os arquivos."); } });
    return () => { alive = false; };
  }, [id]);

  const o = payload?.opportunity;
  const src: Source = o?.fonte_json ?? {};
  const evidence = useMemo(() => o ? jsonArray(o.evidencias_json) : [], [o]);
  // Trechos sem o cabeçalho repetido das páginas e sem evidências duplicadas.
  const shownEvidence = useMemo(() => cleanEvidence(evidence), [evidence]);
  const terms = useMemo(() => o?.termos_encontrados ?? [], [o]);
  // Marcações no documento: termos achados no objeto + todo o vocabulário ativo do Mapa de termos.
  const vocabTerms = useMemo(() => {
    const seen = new Set(terms.map(norm)); const out: string[] = [];
    (payload?.vocabulary ?? []).forEach((v) => { const k = norm(v.termo); if (k.length >= 3 && !seen.has(k)) { seen.add(k); out.push(v.termo); } });
    return out;
  }, [payload, terms]);
  const markTerms = useMemo(() => [...terms, ...vocabTerms], [terms, vocabTerms]);
  const extra = useMemo(() => counter ? vocabTerms.map((k) => ({ k, n: counter(k) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n) : null, [counter, vocabTerms]);
  const acc = useMemo(() => counter ? terms.map((k) => { const n = counter(k); return { k, n }; }) : null, [counter, terms]);
  const stored = useMemo<View[]>(() => (payload?.documents ?? []).filter((d) => d.has_file).map((d) => ({ key: `doc:${d.id}`, name: d.documento_nome, meta: `Guardado no Radar${d.paginas ? ` · ${d.paginas} páginas` : ""}`, src: `/api/opportunities/${encodeURIComponent(id)}/documents/${d.id}`, download: `/api/opportunities/${encodeURIComponent(id)}/documents/${d.id}?download=1`, fallback: null })), [payload, id]);
  const fromPncp = useMemo<View[]>(() => (files ?? []).map((f) => ({ key: `pncp:${f.seq}`, name: f.name, meta: [f.type, f.publishedAt ? `publicado no PNCP em ${pncpDate(f.publishedAt).slice(0, 10)}` : null].filter(Boolean).join(" · "), src: `/api/opportunities/${encodeURIComponent(id)}/files/${f.seq}`, download: direct ? `${direct}/arquivos/${f.seq}` : `/api/opportunities/${encodeURIComponent(id)}/files/${f.seq}?download=1`, fallback: pncpBaseOf(payload?.opportunity) ? `${pncpBaseOf(payload?.opportunity)}/arquivos/${f.seq}` : null })), [files, id, direct, payload]);
  // O mesmo arquivo guardado no Radar e publicado no PNCP aparece uma vez só (a cópia guardada).
  const views = useMemo(() => { const kept = new Set(stored.map((v) => norm(v.name))); return [...stored, ...fromPncp.filter((v) => !kept.has(norm(v.name)))]; }, [stored, fromPncp]);
  const file = views.find((v) => v.key === active) ?? (files !== null ? views[0] : stored[0]) ?? null;
  async function upload(picked: File | undefined) {
    if (!picked) return; setBusy("up"); setNotice(null);
    try {
      const prep = await fetch(`/api/opportunities/${encodeURIComponent(id)}/upload`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: picked.name, size: picked.size }) });
      const p = await prep.json(); if (!prep.ok || p.error) throw new Error(p.error || `Falha HTTP ${prep.status}`);
      const put = await fetch(p.signedUrl, { method: "PUT", headers: { "content-type": p.contentType, "x-upsert": "true" }, body: picked });
      if (!put.ok) throw new Error(`O armazenamento recusou o arquivo (HTTP ${put.status}).`);
      const done = await fetch(`/api/opportunities/${encodeURIComponent(id)}/upload/complete`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: p.path, name: picked.name }) });
      const d = await done.json(); if (!done.ok || d.error) throw new Error(d.error || `Falha HTTP ${done.status}`);
      await load(true); setActive(`doc:${d.id}`); setCounter(null);
      setNotice({ ok: true, text: `Edital guardado no Radar: ${d.pages || "?"} páginas lidas. Já pode fazer perguntas sobre ele.` });
      mirror.current?.scrollIntoView({ block: "start" });
    } catch (e) { setNotice({ ok: false, text: e instanceof Error ? e.message : "Não foi possível enviar o arquivo." }); } finally { setBusy(""); }
  }
  const orgaoPage = useMemo(() => { const raw = String(o?.fonte_json?.linkSistemaOrigem || "").trim(); if (!raw) return null; const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`; try { return new URL(url).toString(); } catch { return null; } }, [o]);
  const pncpPage = useMemo(() => { const m = String(o?.fonte_json?.numeroControlePNCP || "").match(/^(\d{14})-\d-(\d+)\/(\d{4})$/); return m ? `https://pncp.gov.br/app/editais/${m[1]}/${m[3]}/${Number(m[2])}` : null; }, [o]);

  async function status(s: string, motivo = "") {
    if (!o) return; setBusy("status"); setNotice(null);
    try { const saved = await setTriage(o.id, s, motivo); setPayload((cur) => cur && { ...cur, opportunity: { ...cur.opportunity, ...saved } }); patchRow(o.id, saved); setMoved(true); }
    catch (e) { setNotice({ ok: false, text: e instanceof Error ? e.message : "Não foi possível salvar o status." }); } finally { setBusy(""); }
  }
  /** Leva o documento aberto à primeira ocorrência de um termo (chips de termos da Evidência). */
  function goToTerm(term: string) { const r = viewer.current?.search(term) ?? null; if (r?.length) viewer.current?.jumpTo({ page: r[0].page, text: r[0].text }); }
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: "nearest" }); }, [turns]);
  const readCount = (payload?.documents ?? []).filter((d) => d.has_file).length;
  async function readAttachments(): Promise<boolean> { setBusy("docs"); setNotice(null); try { const r = await fetch(`/api/opportunities/${encodeURIComponent(id)}/documents`, { method: "POST" }); const b = await r.json(); if (!r.ok || b.error) throw new Error(b.error || `Falha HTTP ${r.status}`); setNotice({ ok: true, text: `Leitura concluída: ${b.processed ?? 0} anexos processados, ${b.pages ?? 0} páginas.` }); await load(true); return true; } catch (e) { setNotice({ ok: false, text: e instanceof Error ? e.message : "Não foi possível ler os anexos." }); return false; } finally { setBusy(""); } }
  async function ask(mode: "pergunta" | "resumo" = "pergunta") {
    const question = mode === "resumo" ? "Faça um resumo executivo do edital." : q.trim();
    if (mode === "pergunta" && question.length < 3) return;
    // Sem nenhum arquivo guardado (ou só anexos ignorados antes), o Radar lê os anexos do PNCP antes de perguntar.
    if (!payload?.documents.some((d) => d.has_file)) await readAttachments();
    const history = turns.filter((t) => !t.pending && !t.failed && t.answer).slice(-3).map((t) => ({ question: t.question, answer: t.answer }));
    setBusy(mode === "resumo" ? "sum" : "ask"); setNotice(null); viewer.current?.clearFocus(); if (mode === "pergunta") setQ("");
    setTurns((cur) => [...cur, { question, label: mode === "resumo" ? "Resumo do edital" : question, answer: "", citations: [], pending: true }]);
    const finish = (patch: Partial<Turn>) => setTurns((cur) => cur.map((t, i) => i === cur.length - 1 ? { ...t, ...patch, pending: false } : t));
    try {
      const r = await fetch(`/api/opportunities/${encodeURIComponent(id)}/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question, mode, history }) });
      const b = await r.json(); if (!r.ok || b.error) throw new Error(b.error || `Falha HTTP ${r.status}`);
      const omitted = Array.isArray(b.omitted) && b.omitted.length ? `\n\nFicaram de fora desta leitura: ${b.omitted.join("; ")}.` : "";
      const coverage = typeof b.coverage === "string" && b.coverage ? b.coverage : "";
      const cost = b.usage && typeof b.usage.costUsd === "number" ? `Custo estimado desta resposta: US$ ${b.usage.costUsd.toFixed(3).replace(".", ",")}.` : "";
      finish({ answer: (typeof b.answer === "string" ? b.answer : "") + omitted, citations: Array.isArray(b.citations) ? b.citations : [], meta: [coverage, cost].filter(Boolean).join(" ") });
    } catch (e) { finish({ failed: true, answer: e instanceof Error ? e.message : "Não foi possível consultar o edital." }); } finally { setBusy(""); }
  }
  function submit(e: FormEvent) { e.preventDefault(); void ask(); }
  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!busy) void ask(); } }

  if (error) return <section className="page"><div><Link href="/oportunidades" className="back">&larr; Voltar às oportunidades</Link></div><Err message={error} onRetry={() => setRev((n) => n + 1)}/></section>;
  if (!o) return <section className="page"><div><Link href="/oportunidades" className="back">&larr; Voltar às oportunidades</Link></div><div className="card loading">{loading ? "Carregando o edital…" : "Edital indisponível."}</div></section>;

  const c = catOf(o.segmento_principal_id);
  const d = days(src.dataEncerramentoProposta ? `${src.dataEncerramentoProposta}-03:00` : o.data_encerramento);
  const st = ST[o.status_triagem] ? o.status_triagem : "nova";
  const found = acc ? acc.filter((x) => x.n > 0).length : 0;
  const ringV = acc && acc.length ? Math.round(found / acc.length * 100) : 0;

  return <section className="page" style={cv(o.segmento_principal_id)}>
    <div><Link href="/oportunidades" className="back">&larr; Voltar às oportunidades</Link></div>
    <div className="card dhead">
      <div className="dchips">{c ? <span className="tag" style={cv(c.id)}>{c.nome}</span> : <span className="tag none">Sem categoria</span>}{src.modalidadeNome && <span className="dchip dk">{src.modalidadeNome}</span>}{src.usuarioNome && <span className="dchip" title="Sistema de compras usado pelo órgão">{src.usuarioNome}</span>}</div>
      <h1 className="dorg">{o.orgao || "Órgão não informado"}</h1>
      <div className="dline">{src.modalidadeNome || "Edital"} {o.numero_edital} · {[o.municipio, o.uf].filter(Boolean).join("/")}</div>
      {src.unidadeOrgao?.nomeUnidade && <div className="dline2">Unidade compradora: <b>{src.unidadeOrgao.nomeUnidade}</b></div>}
      <div className="dlbl">Objeto</div><p className="dobj">{o.objeto || "Objeto não informado"}</p>
      <div className="dfacts">
        <div className="df"><span>Encerramento das propostas</span><b className={d != null && d <= 3 ? "hot" : ""}>{pncpDate(src.dataEncerramentoProposta || o.data_encerramento)}{d != null ? ` · ${d <= 0 ? "hoje" : `D+${d}`}` : ""}</b></div>
        <div className="df"><span>Início das propostas</span><b>{pncpDate(src.dataAberturaProposta)}</b></div>
        <div className="df"><span>Publicação no PNCP</span><b>{pncpDate(src.dataPublicacaoPncp)}</b></div>
        <div className="df"><span>Valor estimado</span><b>{brl(o.valor_estimado)}</b></div>
        <div className="df"><span>Modo de disputa</span><b>{src.modoDisputaNome || "Não informado"}</b></div>
        <div className="df"><span>Situação no PNCP</span><b>{src.situacaoCompraNome || "Não informado"}</b></div>
        <div className="df"><span>Processo</span><b>{src.processo || "Não informado"}</b></div>
        <div className="df"><span>Amparo legal</span><b>{src.amparoLegal?.nome || "Não informado"}</b></div>
        <div className="df"><span>Registro de preços</span><b>{src.srp == null ? "Não informado" : src.srp ? "Sim" : "Não"}</b></div>
        <div className="df"><span>Aderência no Radar</span><b>{o.aderencia_percentual ?? 0}%</b></div>
        <div className="df"><span>Status na Triagem</span><b className={`st-b ${ST[st].cls}`} style={{ color: st === "em_analise" ? "var(--warn)" : st === "aprovada" ? "var(--ok)" : st === "descartada" ? "var(--crit)" : undefined }}>{ST[st].one}{o.triagem_atualizada_em && st !== "nova" ? <small style={{ fontWeight: 400, color: "var(--muted)" }}> · {fmtTs(o.triagem_atualizada_em)}</small> : null}</b></div>
      </div>
      <div className="triage"><div className="lbl">Status deste edital</div>
        <div className="stc" role="radiogroup" aria-label="Status deste edital">{ST_KEYS.map((k) => <button key={k} className={`sto ${ST[k].cls}`} type="button" role="radio" aria-checked={st === k} disabled={busy === "status"} onClick={() => void status(k, k === "descartada" ? (o.motivo_descarte || REASONS[0]) : "")}><b>{ST[k].one}</b><small>{DEST[k]}</small></button>)}</div>
        {moved && <div className="stmsg"><span>Feito. Este edital está agora na coluna <b>{ST[st].many}</b> da Triagem.</span><Link href="/triagem">Abrir a Triagem &rarr;</Link></div>}
        {st === "descartada" && <div className="reasons"><span>Motivo do descarte:</span>{REASONS.map((r) => <button key={r} className="chip" type="button" aria-pressed={o.motivo_descarte === r} onClick={() => void status("descartada", r)}>{r}</button>)}</div>}
      </div>
      <div className="dlbl">Arquivos publicados no PNCP</div>
      {views.length > 0 && <div className="files">{views.map((v) => <div className="file" key={v.key} style={v.key === file?.key ? { borderColor: "var(--cc,var(--brand))" } : undefined}>{DOC}<div><b>{v.name}</b><small>{v.meta}</small></div><button className="btn small" type="button" onClick={() => { setActive(v.key); setCounter(null); mirror.current?.scrollIntoView({ block: "start" }); }}>Ver documento</button><a className="btn small" href={v.download}>Baixar</a></div>)}</div>}
      {files === null ? <p className="sub">Consultando o PNCP…</p> : !files.length && <p className="sub">{filesError || "O PNCP não lista arquivos para esta compra."}</p>}
      {!fromPncp.length && <div className="upl"><p className="sub" style={{ margin: "6px 0" }}>{stored.length ? "Pode enviar outro arquivo deste edital, se quiser." : "Sem o arquivo do PNCP, envie o PDF do edital: baixe no portal do PNCP ou no sistema do órgão e escolha o arquivo aqui. O Radar guarda, marca os termos e responde perguntas sobre ele."}</p>
        <div className="head-actions">{pncpPage && <a className="btn small" href={pncpPage} target="_blank" rel="noreferrer">1. Abrir no portal do PNCP</a>}{orgaoPage && <a className="btn small" href={orgaoPage} target="_blank" rel="noreferrer">{pncpPage ? "ou abrir no sistema do órgão" : "1. Abrir no sistema do órgão"}</a>}<label className="btn small primary" style={{ cursor: busy ? "wait" : "pointer" }}>{busy === "up" ? "Enviando e lendo…" : pncpPage ? "2. Enviar o PDF do edital" : "Enviar o PDF do edital"}<input type="file" accept=".pdf,.docx,application/pdf" hidden disabled={Boolean(busy)} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }}/></label></div></div>}
    </div>
    {notice && <div className={notice.ok ? "okmsg" : "err"} role="status">{notice.text}</div>}

    <div className="dgrid">
      <div className="card"><div className="card-h"><div><h2>Evidência e acurácia</h2><small>Por que esta licitação entrou no Radar</small></div></div>
        <div className="evid">
          {shownEvidence.length ? shownEvidence.map((e, i) => <button key={i} type="button" className="ev-btn" title={e.page ? "Mostrar este trecho no documento" : undefined} onClick={() => viewer.current?.jumpTo({ page: e.page, text: e.jump })}><div className="ev"><small>{e.label}</small>{e.text}</div></button>)
            : terms.length ? <div className="ev"><small>Evidência · Objeto</small>{o.objeto}</div> : <div className="ev"><small>Sem evidência</small>Nenhum termo SisnacMed foi encontrado no objeto desta licitação.</div>}
          {terms.length > 0 && <div className="acc">{acc ? <Ring v={ringV}/> : <Ring v={0}/>}<div className="kw">{terms.map((k) => { const n = acc?.find((x) => x.k === k)?.n ?? null; const pct = n == null ? 0 : n > 0 ? 100 : 0;
            return <div key={k} className={`kwr ${pct ? "" : "zero"}`}><span className="nm" title={k}>{k}</span><span className="pc">{n == null ? "…" : `${n}×`}</span><div className="tr"><span style={{ width: `${pct}%` }}/></div><span className="oc">{n == null ? "aguardando o documento" : n ? "no documento aberto" : "não aparece no documento aberto"}</span></div>; })}</div></div>}
          {terms.length > 0 && <p className="accnote">A aderência de {o.aderencia_percentual}% vem do texto do objeto no PNCP.</p>}
          {extra && extra.length > 0 && <div className="kw-more"><small>Outros termos do Mapa de termos neste documento</small><div>{extra.slice(0, 16).map((x) => <button key={x.k} type="button" className="pchip" onClick={() => goToTerm(x.k)}>{x.k} · {x.n}×</button>)}{extra.length > 16 && <span className="pchip">+{extra.length - 16}</span>}</div></div>}
        </div>
      </div>
      <aside className="card ask" aria-label="Faça buscas no edital">
        <div className="card-h"><div><h2>Faça buscas no edital</h2><small>Pergunte qualquer coisa sobre o edital: o que ele está solicitando, uma dúvida sobre um item, uma sugestão para a proposta. A API do Claude lê o edital e os anexos e responde citando o documento e a página.</small></div></div>
        <div className="chat" aria-live="polite">
          {!turns.length && <div className="msg a">{readCount ? `${readCount} ${readCount === 1 ? "documento lido" : "documentos lidos"}. Escreva sua pergunta abaixo.` : "Na primeira pergunta, o Radar lê o edital e os anexos do PNCP. Isso pode levar de 1 a 2 minutos; as perguntas seguintes são mais rápidas."}</div>}
          {turns.map((t, i) => <div key={i} className="turn">
            <div className="msg q">{t.label}</div>
            {t.pending ? <div className="msg a wait">{busy === "docs" ? "Lendo o edital e os anexos…" : "O Claude está lendo o edital para responder…"}</div>
              : <div className={`msg a${t.failed ? " fail" : ""}`}><div style={{ whiteSpace: "pre-wrap" }}>{t.answer}</div>{t.citations.length > 0 && <div className="accnote" style={{ margin: "8px 0 4px" }}>Trechos do edital usados na resposta. Clique para ir ao trecho.</div>}{t.citations.map((ct, j) => <button key={j} className="src" type="button" onClick={() => viewer.current?.jumpTo({ page: ct.page ?? null, text: ct.excerpt ?? null })}><span className="path">{ct.document || "Documento"}{ct.page != null ? ` › página ${ct.page}${ct.endPage ? `–${ct.endPage}` : ""}` : ""}</span>“{ct.excerpt || "Trecho não retornado"}”</button>)}{t.meta && <div className="accnote" style={{ marginTop: 8 }}>{t.meta}</div>}</div>}
          </div>)}
          <div ref={chatEnd}/>
        </div>
        <form className="askf ask-box" onSubmit={submit}>
          <textarea className="input" rows={3} placeholder="Ex.: O que o edital está solicitando? Estou com dúvida sobre a habilitação técnica. Que riscos devo observar na proposta?" aria-label="Busca no edital" value={q} maxLength={2000} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}/>
          <div className="ask-row"><small>Enter envia · Shift+Enter quebra a linha</small><button className="btn primary" type="submit" disabled={Boolean(busy) || q.trim().length < 3}>{busy === "ask" ? "Consultando…" : "Perguntar"}</button></div>
        </form>
        <div className="ask-ai"><div className="head-actions"><button className="btn small" type="button" disabled={Boolean(busy)} onClick={() => void ask("resumo")}>{busy === "sum" ? "Resumindo…" : "Resumir edital"}</button><button className="btn small" type="button" disabled={Boolean(busy)} onClick={() => void readAttachments()} title="Baixa de novo os arquivos do PNCP">{busy === "docs" ? "Lendo os anexos…" : "Reler anexos do PNCP"}</button>{turns.length > 0 && <button className="btn small" type="button" disabled={Boolean(busy)} onClick={() => { setTurns([]); viewer.current?.clearFocus(); }}>Nova conversa</button>}</div></div>
      </aside>
    </div>

    <div className="mirror" ref={mirror}>
      {file ? <PdfViewer ref={viewer} key={file.key} src={file.src} fallbackSrc={file.fallback} downloadHref={file.download} title={`${file.name} · ${o.orgao}`} terms={markTerms} onReady={(count) => setCounter(() => count)}/>
        : files && <div className="card empty"><b>Documento ainda não disponível</b><br/>{filesError ? "O PNCP não entregou o arquivo ao Radar. Use o botão “Enviar o PDF do edital” acima." : "O PNCP não publicou arquivos para esta compra."}</div>}
    </div>
  </section>;
}
