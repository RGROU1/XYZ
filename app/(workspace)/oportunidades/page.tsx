"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Search, SlidersHorizontal } from "lucide-react";
import { ApiError, MultiSelect } from "@/components/multi-select";
import { SegmentBadge } from "@/components/segment-badge";
import { REGIONS, SEGMENTS, TRIAGE_STATUSES } from "@/lib/shared/constants";

type Opportunity = { id: string; numero_edital: string; orgao: string; uf: string; regiao?: string; municipio?: string; objeto: string; aderencia_percentual: number; segmento_principal_id: string | null; termos_encontrados: string[] | null; data_encerramento: string; status_triagem: string };
type Result = { data: Opportunity[]; total: number; page: number; pageSize: number; pages: number };
const regions = ["Brasil", ...Array.from(new Set(Object.values(REGIONS)))];
const allUfs = Object.keys(REGIONS).sort();
const deadline = (value: string) => { const time = Date.parse(value); if (Number.isNaN(time)) return "—"; const days = Math.ceil((time - Date.now()) / 86400000); return days >= 0 ? `D+${days}` : `Encerrado há ${Math.abs(days)} dia${Math.abs(days) === 1 ? "" : "s"}`; };
const fmtDate = (value: string) => { const time = Date.parse(value); return Number.isNaN(time) ? "—" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(time); };

export default function OpportunitiesPage() {
  const [search, setSearch] = useState("");
  const [region, setRegion] = useState("Brasil");
  const [ufs, setUfs] = useState<string[]>([]);
  const [segments, setSegments] = useState<string[]>([]);
  const [minScore, setMinScore] = useState("30");
  const [status, setStatus] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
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

  return <div className="page-content"><div className="page-head"><div><div className="eyebrow">Radar de editais</div><h1>Oportunidades</h1><p>Filtre e priorize oportunidades públicas retornadas pelo PNCP.</p></div><div className="head-actions"><span className="status-chip"><SlidersHorizontal size={13}/> Filtros aplicados à consulta real</span></div></div>
    <section className="card filterbar" aria-label="Filtros de oportunidades"><div className="search-box"><Search size={14}/><input className="input" aria-label="Buscar edital, órgão ou objeto" placeholder="Buscar órgão, edital ou objeto…" value={search} onChange={(event) => setSearch(event.target.value)}/></div>
      <select className="select" aria-label="Região" value={region} onChange={(event) => setRegion(event.target.value)}>{regions.map((value) => <option key={value}>{value}</option>)}</select><MultiSelect label="UFs" options={availableUfs.map((uf) => ({ value: uf, label: uf }))} selected={ufs} onChange={setUfs}/><MultiSelect label="Segmentos" options={SEGMENTS.map((item) => ({ value: item.id, label: item.name }))} selected={segments} onChange={setSegments}/>
      <select className="select" aria-label="Recorte de relevância" value={minScore === "30" ? "30" : minScore === "1" ? "1" : minScore === "0" ? "0" : "custom"} onChange={(event) => setMinScore(event.target.value)}><option value="30">Com evidência de produto</option><option value="1">Incluir indícios para revisão</option><option value="0">Toda a base coletada</option>{!["30","1","0"].includes(minScore) && <option value="custom">Filtro personalizado</option>}</select>
      <label className="meta-item" style={{ gap: 5 }}>Aderência ≥ <input className="input" type="number" min="0" max="100" step="1" aria-label="Aderência mínima" value={minScore} onChange={(event) => setMinScore(event.target.value)} style={{ width: 70 }}/>%</label>
      <select className="select" aria-label="Status de triagem" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Todos os status</option>{TRIAGE_STATUSES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
      <label className="meta-item">De <input className="input" type="date" aria-label="Encerramento a partir de" value={fromDate} onChange={(event) => setFromDate(event.target.value)}/></label><label className="meta-item">Até <input className="input" type="date" aria-label="Encerramento até" value={toDate} onChange={(event) => setToDate(event.target.value)}/></label>
    </section>
    {error ? <ApiError message={error}/> : <section className="card"><div className="card-head"><div><h2 className="card-title">Resultados</h2><div className="card-note">{result ? `${result.total.toLocaleString("pt-BR")} oportunidade${result.total === 1 ? "" : "s"} · página ${result.page} de ${result.pages}` : loading ? "Consultando filtros…" : "Nenhuma resposta disponível"}</div></div>{loading && <span className="loading" role="status" style={{ padding: 0 }}>Atualizando…</span>}</div>
      <div className="table-wrap"><table className="table"><thead><tr><th>Oportunidade / órgão</th><th>UF</th><th>Segmento</th><th>Termos</th><th>Aderência</th><th>Prazo</th><th>Status</th></tr></thead><tbody>{result?.data.map((row) => <tr key={row.id}><td><Link href={`/oportunidades/${row.id}`}><div className="table-title">{row.objeto || row.numero_edital}</div><div className="table-sub">Edital {row.numero_edital} · {row.orgao}{row.municipio ? ` · ${row.municipio}` : ""}</div></Link></td><td>{row.uf || "—"}</td><td><SegmentBadge segmentId={row.segmento_principal_id}/></td><td>{row.termos_encontrados?.length ? row.termos_encontrados.slice(0, 3).join(", ") : "—"}</td><td><strong className="score" style={{ fontSize: 14 }}>{Number(row.aderencia_percentual ?? 0)}%</strong></td><td><span className={`deadline ${Date.parse(row.data_encerramento) - Date.now() <= 3 * 86400000 ? "urgent" : ""}`}>{deadline(row.data_encerramento)}</span><div className="table-sub">{fmtDate(row.data_encerramento)}</div></td><td><span className={`status-pill ${row.status_triagem}`}>{TRIAGE_STATUSES.find((item) => item.id === row.status_triagem)?.label ?? row.status_triagem}</span></td></tr>)}</tbody></table></div>
      {!loading && result?.data.length === 0 && <div className="empty-state"><strong>Nenhuma oportunidade encontrada</strong><p>Não há resultados para a consulta recebida. Ajuste os filtros para consultar outros editais.</p></div>}
      {result && <footer className="pagination"><span>{result.total.toLocaleString("pt-BR")} resultados · 20 por página</span><div className="pagination-controls"><button className="button button-small" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading} aria-label="Página anterior"><ArrowLeft size={12}/> Anterior</button><span className="button button-small" aria-current="page">{result.page} / {Math.max(1, result.pages)}</span><button className="button button-small" onClick={() => setPage((value) => Math.min(result.pages, value + 1))} disabled={page >= result.pages || loading} aria-label="Próxima página">Próxima <ArrowRight size={12}/></button></div></footer>}
    </section>}
  </div>;
}
