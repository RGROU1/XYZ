"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, ArrowRight, BriefcaseBusiness, CalendarClock, Layers3, RefreshCw } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, BarChart, Bar, Cell } from "recharts";
import { ApiError, MultiSelect } from "@/components/multi-select";
import { SegmentBadge } from "@/components/segment-badge";
import { REGIONS, SEGMENTS, TRIAGE_STATUSES } from "@/lib/shared/constants";

type Row = { id: string; numero_edital: string; orgao: string; uf: string; objeto: string; aderencia_percentual: number; segmento_principal_id: string | null; termos_encontrados: string[] | null; data_encerramento: string; status_triagem: string };
type Dashboard = { kpis: { opportunities: number; highFit: number; dueSoon: number; activeTerms: number }; opportunities: Row[]; trend: Array<{ date: string; label: string; count: number }>; segmentCounts: Array<{ id: string; name: string; color: string; count: number }>; connector: { status: string; ultima_sincronizacao: string | null; total_coletado: number } | null };
const regions = ["Brasil", ...Array.from(new Set(Object.values(REGIONS)))];
const ufList = Object.keys(REGIONS).sort();

function daysLeft(date?: string) { if (!date) return null; const t = Date.parse(date); return Number.isNaN(t) ? null : Math.ceil((t - Date.now()) / 86400000); }
function dateLabel(date?: string | null) { if (!date) return "—"; const parsed = new Date(date); return Number.isNaN(parsed.getTime()) ? "—" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(parsed); }

export default function DashboardPage() {
  const [region, setRegion] = useState("Brasil");
  const [ufs, setUfs] = useState<string[]>([]);
  const [segments, setSegments] = useState<string[]>([]);
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const availableUfs = useMemo(() => region === "Brasil" ? ufList : ufList.filter((uf) => REGIONS[uf] === region), [region]);

  useEffect(() => { setUfs((current) => current.filter((uf) => availableUfs.includes(uf))); }, [availableUfs]);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    const params = new URLSearchParams();
    if (segments.length) params.set("segments", segments.join(","));
    if (ufs.length) params.set("ufs", ufs.join(","));
    if (region !== "Brasil") params.set("region", region);
    try {
      const response = await fetch(`/api/dashboard${params.size ? `?${params}` : ""}`, { cache: "no-store", signal });
      const body = await response.json();
      if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`);
      setData(body as Dashboard);
    } catch (cause) { if (!signal?.aborted) { setData(null); setError(cause instanceof Error ? cause.message : "Erro inesperado ao consultar o painel."); } }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [region, segments, ufs]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load, revision]);

  const kpis = data?.kpis;
  return <div className="page-content">
    <div className="page-head"><div><div className="eyebrow">Radar SisnacMed</div><h1>Visão geral</h1><p>Oportunidades públicas com aderência ao portfólio.</p></div><div className="head-actions"><Link href="/oportunidades" className="button button-primary"><BriefcaseBusiness size={14}/> Abrir radar <ArrowRight size={14}/></Link><button className="button" onClick={() => setRevision((n) => n + 1)} disabled={loading}><RefreshCw size={14}/> Atualizar</button></div></div>
    <section className="card filterbar" aria-label="Filtros geográficos e de segmento">
      <label className="eyebrow" htmlFor="dashboard-region">Abrangência</label><select id="dashboard-region" className="select" value={region} onChange={(event) => setRegion(event.target.value)}>{regions.map((item) => <option key={item}>{item}</option>)}</select>
      <MultiSelect label="UFs" options={availableUfs.map((uf) => ({ value: uf, label: uf }))} selected={ufs} onChange={setUfs}/>
      <MultiSelect label="Segmentos" options={SEGMENTS.map((segment) => ({ value: segment.id, label: segment.name }))} selected={segments} onChange={setSegments}/>
      {loading && <span className="loading" style={{ padding: 0 }} role="status">Atualizando…</span>}
    </section>
    {error ? <ApiError message={error} onRetry={() => setRevision((n) => n + 1)}/> : data && kpis ? <>
      <section className="grid kpi-grid" aria-label="Indicadores reais">
        {[[BriefcaseBusiness, "Oportunidades abertas", kpis.opportunities, "No recorte selecionado"], [Activity, "Alta aderência", kpis.highFit, "Classificadas pela aderência"], [CalendarClock, "Encerram em até 3 dias", kpis.dueSoon, "Prazo conforme PNCP"], [Layers3, "Termos ativos", kpis.activeTerms, "Vocabulário do radar"]].map(([Icon, label, value, foot], index) => { const KpiIcon = Icon as typeof BriefcaseBusiness; return <article className="card kpi-card" key={index}><div className="kpi-top"><span>{label as string}</span><span className="kpi-icon"><KpiIcon size={15}/></span></div><div className="kpi-value">{Number(value).toLocaleString("pt-BR")}</div><div className="kpi-foot">{foot as string}</div></article>; })}
      </section>
      <section className="grid analytics-grid">
        <article className="card"><header className="card-head"><div><h2 className="card-title">Entrada de oportunidades</h2><div className="card-note">Série retornada pelo painel para o recorte atual</div></div></header><div className="chart-wrap">{data.trend.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={data.trend} margin={{ top: 5, right: 15, left: -20, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" stroke="#edf0ef"/><XAxis dataKey="label" tick={{ fontSize: 9, fill: "#87979a" }}/><YAxis allowDecimals={false} tick={{ fontSize: 9, fill: "#87979a" }}/><Tooltip/><Line type="monotone" dataKey="count" name="Oportunidades" stroke="#087f73" strokeWidth={2.5} dot={{ r: 3 }}/></LineChart></ResponsiveContainer> : <div className="empty-state">Sem pontos de série na resposta do servidor.</div>}</div></article>
        <article className="card"><header className="card-head"><div><h2 className="card-title">Por segmento</h2><div className="card-note">Contagens retornadas pelo painel</div></div></header><div className="chart-wrap">{data.segmentCounts.length ? <ResponsiveContainer width="100%" height="100%"><BarChart data={data.segmentCounts} layout="vertical" margin={{ top: 2, right: 12, left: 5, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" stroke="#edf0ef" horizontal={false}/><XAxis type="number" allowDecimals={false} tick={{ fontSize: 9, fill: "#87979a" }}/><YAxis type="category" dataKey="name" width={105} tick={{ fontSize: 9, fill: "#53696e" }}/><Tooltip/><Bar dataKey="count" name="Oportunidades" radius={[0, 4, 4, 0]}>{data.segmentCounts.map((item) => <Cell key={item.id} fill={item.color}/>)}</Bar></BarChart></ResponsiveContainer> : <div className="empty-state">Nenhuma contagem de segmento retornada.</div>}</div></article>
      </section>
      <section className="content-grid"><article className="card"><header className="card-head"><div><h2 className="card-title">Oportunidades prioritárias</h2><div className="card-note">Até seis registros retornados pelo dashboard</div></div><Link href="/oportunidades" className="button button-small">Ver radar <ArrowRight size={12}/></Link></header>
        {data.opportunities.length ? <div className="opportunity-list">{data.opportunities.map((row) => { const days = daysLeft(row.data_encerramento); return <Link href={`/oportunidades/${row.id}`} className="opportunity-row" key={row.id}><div><div className="opportunity-title">{row.objeto || row.numero_edital}</div><div className="opportunity-meta"><span className="meta-item">{row.orgao}</span><span className="meta-item">{row.uf}</span><SegmentBadge segmentId={row.segmento_principal_id}/></div></div><div><div className="score">{row.aderencia_percentual}%</div><div className="score-label">aderência</div></div><div className={`deadline ${days !== null && days <= 3 ? "urgent" : ""}`}>{days === null ? "Prazo não informado" : days >= 0 ? `D+${days}` : `Encerrado há ${Math.abs(days)}d`}</div></Link>; })}</div> : <div className="empty-state"><strong>Nenhuma oportunidade neste recorte</strong><p>A API não retornou oportunidades para os filtros selecionados.</p></div>}</article>
        <aside className="card side-panel"><h3>Conector PNCP</h3><p>Estado informado pelo endpoint do dashboard.</p>{data.connector ? <><div className={`connection-state ${data.connector.status === "conectado" ? "online" : "error"}`}><span className="status-dot"/>{data.connector.status}</div><div className="detail-section"><div className="connector-meta">Última sincronização: {dateLabel(data.connector.ultima_sincronizacao)}</div><div className="connector-meta">Total coletado: {Number(data.connector.total_coletado).toLocaleString("pt-BR")}</div></div></> : <div className="callout">O dashboard retornou conector sem registro PNCP.</div>}<Link href="/conectores" className="button button-small" style={{ marginTop: 14 }}>Ver conectores <ArrowRight size={12}/></Link></aside></section>
    </> : <div className="card loading" role="status">{loading ? "Carregando dados reais do painel…" : "Nenhum dado retornado."}</div>}
  </div>;
}
