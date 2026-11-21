"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Calendar, Search } from "lucide-react";
import { ApiError, MultiSelect } from "@/components/multi-select";
import { REGIONS, SEGMENTS, TRIAGE_STATUSES } from "@/lib/shared/constants";

type Opportunity = { id: string; numero_edital: string; orgao: string; uf: string; regiao?: string; municipio?: string; objeto: string; valor_estimado?: number | null; modalidade?: string | null; aderencia_percentual: number; segmento_principal_id: string | null; termos_encontrados: string[] | null; data_encerramento: string; status_triagem: string };
type Result = { data: Opportunity[]; total: number; page: number; pageSize: number; pages: number };
const regions = ["Brasil", ...Array.from(new Set(Object.values(REGIONS)))];
const allUfs = Object.keys(REGIONS).sort();
const fmtDate = (value: string) => { const time = Date.parse(value); return Number.isNaN(time) ? "—" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(time); };

export default function OpportunitiesPage() {
  const [search, setSearch] = useState("");
  const [region, setRegion] = useState("Brasil");
  const [ufs, setUfs] = useState<string[]>([]);
  const [segments, setSegments] = useState<string[]>([]);
  const [minScore, setMinScore] = useState("0");
  const [status, setStatus] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<"table" | "columns">("table");
  useEffect(() => { const query = new URLSearchParams(window.location.search); const initial = query.get("segments"); if (initial) setSegments(initial.split(",").filter((value) => SEGMENTS.some((item) => item.id === value))); const score = Number(query.get("minScore")); if (query.has("minScore") && Number.isInteger(score) && score >= 0 && score <= 100) setMinScore(String(score)); }, []);
  const availableUfs = useMemo(() => region === "Brasil" ? allUfs : allUfs.filter((uf) => REGIONS[uf] === region), [region]);
  useEffect(() => setUfs((current) => current.filter((uf) => availableUfs.includes(uf))), [availableUfs]);
  useEffect(() => { setPage(1); }, [search, region, ufs, segments, minScore, status, fromDate, toDate]);
  useEffect(() => {
    const controller = new AbortController(); const timer = window.setTimeout(async () => {
      setLoading(true); setError("");
      const params = new URLSearchParams({ page: String(page), pageSize: "20" });
      if (search.trim()) params.set("search", search.trim()); if (segments.length) params.set("segments", segments.join(",")); if (ufs.length) params.set("ufs", ufs.join(",")); if (region !== "Brasil") params.set("region", region); if (minScore) params.set("minScore", minScore); if (status) params.set("status", status); if (fromDate) params.set("fromDate", fromDate); if (toDate) params.set("toDate", toDate);
      try { const response = await fetch(`/api/opportunities?${params}`, { cache: "no-store", signal: controller.signal }); const body = await response.json(); if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`); setResult(body as Result); }
      catch (cause) { if (!controller.signal.aborted) { setResult(null); setError(cause instanceof Error ? cause.message : "Erro ao buscar oportunidades."); } }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [page, search, region, ufs, segments, minScore, status, fromDate, toDate]);

  return <div className="page-content"><div className="page-head"><div><div className="eyebrow">Radar de editais</div><h1>Oportunidades</h1><p>Lista geral dos editais coletados, da maior para a menor aderência. Filtre por categoria, região e prazo.</p></div><div className="view-toggle" role="group" aria-label="Forma de exibir"><button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>Tabela</button><button type="button" aria-pressed={view === "columns"} onClick={() => setView("columns")}>Colunas por categoria</button></div></div>
    <section className="card filterbar" aria-label="Filtros de oportunidades"><div className="search-box"><Search size={14}/><input className="input" aria-label="Buscar edital, órgão ou objeto" placeholder="Buscar órgão, edital ou objeto…" value={search} onChange={(event) => setSearch(event.target.value)}/></div>
      <select className="select" aria-label="Região" value={region} onChange={(event) => setRegion(event.target.value)}>{regions.map((value) => <option key={value}>{value}</option>)}</select><MultiSelect label="UFs" options={availableUfs.map((uf) => ({ value: uf, label: uf }))} selected={ufs} onChange={setUfs}/><MultiSelect label="Segmentos" options={SEGMENTS.map((item) => ({ value: item.id, label: item.name }))} selected={segments} onChange={setSegments}/>
      <select className="select" aria-label="Recorte de relevância" value={minScore === "30" ? "30" : minScore === "1" ? "1" : minScore === "0" ? "0" : "custom"} onChange={(event) => setMinScore(event.target.value)}><option value="0">Toda a base coletada</option><option value="1">Com alguma aderência</option><option value="30">Aderência de 30% ou mais</option>{!["30","1","0"].includes(minScore) && <option value="custom">Filtro personalizado</option>}</select>
      <label className="meta-item" style={{ gap: 5 }}>Aderência ≥ <input className="input" type="number" min="0" max="100" step="1" aria-label="Aderência mínima" value={minScore} onChange={(event) => setMinScore(event.target.value)} style={{ width: 70 }}/>%</label>
      <select className="select" aria-label="Status de triagem" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Todos os status</option>{TRIAGE_STATUSES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
      <label className="meta-item">De <input className="input" type="date" aria-label="Encerramento a partir de" value={fromDate} onChange={(event) => setFromDate(event.target.value)}/></label><label className="meta-item">Até <input className="input" type="date" aria-label="Encerramento até" value={toDate} onChange={(event) => setToDate(event.target.value)}/></label>
    </section>
    {error ? <ApiError message={error}/> : <section className="card"><div className="card-head"><div><h2 className="card-title">Resultados</h2><div className="card-note">{result ? `${result.total.toLocaleString("pt-BR")} oportunidade${result.total === 1 ? "" : "s"} · página ${result.page} de ${result.pages}` : loading ? "Consultando filtros…" : "Nenhuma resposta disponível"}</div></div>{loading && <span className="loading" role="status" style={{ padding: 0 }}>Atualizando…</span>}</div>
      {result && (view === "table" ? <OpportunityTable rows={result.data}/> : <OpportunityColumns rows={result.data}/>)}
      {!loading && result?.data.length === 0 && <div className="empty-state"><strong>Nenhuma oportunidade encontrada</strong><p>Não há resultados para a consulta recebida. Ajuste os filtros para consultar outros editais.</p></div>}
      {result && <footer className="pagination"><span>{result.total.toLocaleString("pt-BR")} resultados · 20 por página</span><div className="pagination-controls"><button className="button button-small" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading} aria-label="Página anterior"><ArrowLeft size={12}/> Anterior</button><span className="button button-small" aria-current="page">{result.page} / {Math.max(1, result.pages)}</span><button className="button button-small" onClick={() => setPage((value) => Math.min(result.pages, value + 1))} disabled={page >= result.pages || loading} aria-label="Próxima página">Próxima <ArrowRight size={12}/></button></div></footer>}
    </section>}
  </div>;
}


const money = (value?: number | null) => value == null || value <= 1 ? null : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(value);
const daysLeft = (value: string) => { const time = Date.parse(value); return Number.isNaN(time) ? null : Math.ceil((time - Date.now()) / 86400000); };
const statusLabel = (id: string) => TRIAGE_STATUSES.find((item) => item.id === id)?.label ?? id;
const colorOf = (id: string | null) => SEGMENTS.find((item) => item.id === id)?.color ?? "var(--line)";

function OpportunityTable({ rows }: { rows: Opportunity[] }) {
  return <div className="otable" role="table" aria-label="Oportunidades">
    <div className="otable-head" role="row"><span>Encerramento</span><span>Nº / Modalidade</span><span>Órgão</span><span>Objeto</span><span>Aderência</span><span>Status</span><span className="right">Valor estimado</span></div>
    {rows.map((row) => { const left = daysLeft(row.data_encerramento); const value = money(row.valor_estimado); const segment = SEGMENTS.find((item) => item.id === row.segmento_principal_id);
      return <Link role="row" className={`otable-row ${row.status_triagem === "descartada" ? "is-discarded" : ""}`} href={`/oportunidades/${row.id}`} key={row.id} style={{ "--segment-color": colorOf(row.segmento_principal_id) } as React.CSSProperties}>
        <span className={left != null && left <= 3 ? "urgent" : ""}><strong>{fmtDate(row.data_encerramento)}</strong><small>{left == null ? "—" : left <= 0 ? "Encerra hoje" : `D+${left}`}</small></span>
        <span><strong>{row.numero_edital}</strong><small>{row.modalidade?.replace("Pregão - Eletrônico", "Pregão Eletrônico") || "Modalidade não informada"}</small></span>
        <span className="clip"><strong title={row.orgao}>{row.orgao}</strong><small>{[row.municipio, row.uf].filter(Boolean).join(" · ")}</small></span>
        <span className="clamp">{row.objeto}</span>
        <span className="fit"><span>{segment?.name ?? "Sem categoria"} · <strong>{Number(row.aderencia_percentual ?? 0)}%</strong></span><i><b style={{ width: `${Math.max(2, Number(row.aderencia_percentual ?? 0))}%` }}/></i></span>
        <span><span className={`status-pill ${row.status_triagem}`}>{statusLabel(row.status_triagem)}</span></span>
        <span className={`right ${value ? "money" : "muted"}`}>{value ?? "Não informado"}</span>
      </Link>; })}
  </div>;
}

function OpportunityColumns({ rows }: { rows: Opportunity[] }) {
  const columns = [...SEGMENTS.map((segment) => ({ id: segment.id as string | null, name: segment.name as string, color: segment.color as string, rows: rows.filter((row) => row.segmento_principal_id === segment.id) })), { id: null, name: "Sem categoria", color: "var(--muted)", rows: rows.filter((row) => !SEGMENTS.some((segment) => segment.id === row.segmento_principal_id)) }].filter((column) => column.rows.length);
  return <div className="board">{columns.map((column) => <section className="board-col" key={column.name} style={{ "--segment-color": column.color } as React.CSSProperties} aria-label={column.name}>
    <header><i/>{column.name}<em>{column.rows.length}</em></header>
    {column.rows.map((row) => { const left = daysLeft(row.data_encerramento); const value = money(row.valor_estimado);
      return <Link className="board-card" href={`/oportunidades/${row.id}`} key={row.id}>
        <span className="board-org">{row.orgao}</span>
        <span className="board-chips"><b className="chip-dark">{Number(row.aderencia_percentual ?? 0)}% aderência</b>{row.modalidade && <b className="chip-soft">{row.modalidade.replace("Pregão - Eletrônico", "Pregão Eletrônico")}</b>}<b className="chip-soft">{statusLabel(row.status_triagem)}</b></span>
        <strong className="board-title">{row.objeto}</strong>
        <span className="board-loc">{[row.municipio, row.uf].filter(Boolean).join("/")} · nº {row.numero_edital}</span>
        <span className="board-foot"><span className={left != null && left <= 3 ? "urgent" : ""}><Calendar size={13}/> {fmtDate(row.data_encerramento)} {left == null ? "" : left <= 0 ? "hoje" : `D+${left}`}</span><span className={value ? "money" : "muted"}>{value ?? "Valor não informado"}</span></span>
      </Link>; })}
  </section>)}</div>;
}
