"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { ApiError } from "@/components/multi-select";
import { SEGMENTS } from "@/lib/shared/constants";

/** Corte de alta aderência usado na Visão geral (lista e indicadores). */
const HIGH = 80;
const MID = 50;

type Row = { id: string; numero_edital: string; orgao: string; uf: string; municipio: string | null; objeto: string; segmento_principal_id: string | null; aderencia_percentual: number; data_encerramento: string; status_triagem: string };
type Dashboard = { collected: number; rows: Row[]; connector: { status: string; ultima_sincronizacao: string | null; total_coletado: number } | null };

const BANDS = [
  { key: "hi", label: `${HIGH}% ou mais`, min: HIGH, max: 100, opacity: 1 },
  { key: "mid", label: `${MID}% a ${HIGH - 1}%`, min: MID, max: HIGH - 1, opacity: 0.55 },
  { key: "lo", label: `1% a ${MID - 1}%`, min: 1, max: MID - 1, opacity: 0.25 },
] as const;

const daysLeft = (value: string) => { const time = Date.parse(value); return Number.isNaN(time) ? null : Math.ceil((time - Date.now()) / 86400000); };
const fmtDate = (value: string | null) => { if (!value) return "—"; const time = Date.parse(value); return Number.isNaN(time) ? "—" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" }).format(time); };
const fmtDateTime = (value: string | null) => { if (!value) return "nunca"; const time = Date.parse(value); return Number.isNaN(time) ? "—" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(time); };
const today = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" }).format(new Date());

export default function DashboardPage() {
  const router = useRouter();
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [segment, setSegment] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store", signal });
      const body = await response.json();
      if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`);
      setData(body as Dashboard);
    } catch (cause) { if (!signal?.aborted) { setData(null); setError(cause instanceof Error ? cause.message : "Erro ao consultar o painel."); } }
    finally { if (!signal?.aborted) setLoading(false); }
  }, []);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);

  async function sync() {
    setSyncing(true); setSyncMessage("");
    try {
      const response = await fetch("/api/ingestion/sync", { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`);
      setSyncMessage("Coleta concluída. Painel atualizado.");
      await load();
    } catch (cause) { setSyncMessage(cause instanceof Error ? cause.message : "Falha na coleta."); }
    finally { setSyncing(false); }
  }

  const rows = data?.rows ?? [];
  const high = rows.filter((row) => row.aderencia_percentual >= HIGH);
  const high7 = high.filter((row) => { const left = daysLeft(row.data_encerramento); return left != null && left >= 0 && left <= 7; });
  const highSegments = new Set(high.map((row) => row.segmento_principal_id)).size;
  const maxFit = rows.reduce((max, row) => Math.max(max, row.aderencia_percentual), 0);
  const bars = useMemo(() => SEGMENTS.map((item) => {
    const own = rows.filter((row) => row.segmento_principal_id === item.id);
    return { ...item, total: own.length, parts: BANDS.map((band) => ({ ...band, n: own.filter((row) => row.aderencia_percentual >= band.min && row.aderencia_percentual <= band.max).length })) };
  }).sort((a, b) => b.parts[0].n - a.parts[0].n || b.total - a.total), [rows]);
  const maxTotal = Math.max(1, ...bars.map((bar) => bar.total));
  const list = high.filter((row) => !segment || row.segmento_principal_id === segment).sort((a, b) => b.aderencia_percentual - a.aderencia_percentual || a.data_encerramento.localeCompare(b.data_encerramento));
  const segmentName = (id: string | null) => SEGMENTS.find((item) => item.id === id)?.name ?? "Sem categoria";
  const segmentColor = (id: string | null) => SEGMENTS.find((item) => item.id === id)?.color ?? "var(--muted)";

  function openBand(segmentId: string, min: number, max: number) {
    if (min >= HIGH) { setSegment(segmentId); return; }
    router.push(`/oportunidades?segments=${segmentId}&minScore=${min}`);
  }

  return <div className="page-content">
    <div className="page-head">
      <div><div className="eyebrow">Painel · {today}</div><h1>SisnacMed Licitações</h1><p>Coleta automática no PNCP, classificação pelas palavras-chave de cada segmento e banco com os editais e seus documentos.</p></div>
      <div className="head-actions"><button className="button" type="button" onClick={() => void sync()} disabled={syncing}><RefreshCw size={14}/> {syncing ? "Coletando…" : "Sincronizar agora"}</button></div>
    </div>
    {syncMessage && <div className="callout" role="status">{syncMessage}</div>}
    {error ? <ApiError message={error} onRetry={() => void load()}/> : !data ? <div className="card loading" role="status">{loading ? "Carregando dados do banco…" : "Nenhum dado retornado."}</div> : <section className="card home-card">
      <header className="card-head"><div><h2 className="card-title">{rows.length.toLocaleString("pt-BR")} editais com aderência, de {data.collected.toLocaleString("pt-BR")} coletados</h2><div className="card-note">Editais por segmento e faixa de aderência, e a lista só das licitações de alta aderência. A lista geral fica em Oportunidades. Última coleta: {fmtDateTime(data.connector?.ultima_sincronizacao ?? null)}.</div></div></header>
      <div className="home-kpis">
        <div><b>{high.length}</b><span>editais com {HIGH}% ou mais</span><small>de {rows.length} com alguma aderência</small></div>
        <div className={high7.length ? "hot" : ""}><b>{high7.length}</b><span>encerram em até 7 dias</span><small>entre os de {HIGH}% ou mais</small></div>
        <div><b>{highSegments}<small> de {SEGMENTS.length}</small></b><span>segmentos com oportunidade</span><small>com pelo menos um edital de {HIGH}%+</small></div>
      </div>
      <div className="home-split">
        <div className="home-left">
          <div className="home-cap">Por segmento</div>
          <div className="seg-bars">{bars.map((bar) => <div className="seg-row" key={bar.id} style={{ "--segment-color": bar.color } as React.CSSProperties}>
            <span className="seg-name"><i/>{bar.name}</span>
            <div className="seg-track">{bar.total ? bar.parts.filter((part) => part.n).map((part) => <button type="button" key={part.key} className="seg-part" style={{ width: `${(part.n / maxTotal) * 100}%`, opacity: part.opacity }} title={`${bar.name}: ${part.n} com ${part.label} de aderência`} aria-label={`${bar.name}: ${part.n} com ${part.label}`} onClick={() => openBand(bar.id, part.min, part.max)}>{part.n / maxTotal > 0.07 ? part.n : ""}</button>) : <span className="seg-empty">nenhum edital</span>}</div>
          </div>)}</div>
          <div className="seg-legend">{BANDS.map((band) => <span key={band.key}><i style={{ opacity: band.opacity }}/>{band.label}</span>)}<span>Cor = segmento · tom mais forte = mais aderência</span></div>
          <p className="home-note">{data.collected - rows.length > 0 ? `Os outros ${(data.collected - rows.length).toLocaleString("pt-BR")} editais coletados têm 0% de aderência e não entram no gráfico. ` : ""}Clique na faixa de {HIGH}% ou mais para filtrar a lista ao lado; as outras faixas abrem em Oportunidades.</p>
        </div>
        <div className="home-right">
          <div className="home-cap"><span>Alta aderência · {HIGH}% ou mais</span><span className="home-count"><b>{list.length}</b> {list.length === 1 ? "edital" : "editais"}{segment ? ` · ${segmentName(segment)}` : ""}{segment && <button type="button" className="button button-small" onClick={() => setSegment(null)}>Todos os segmentos</button>}</span></div>
          {list.length ? <div className="hi-list">{list.map((row) => { const left = daysLeft(row.data_encerramento); return <Link href={`/oportunidades/${row.id}`} className="hi-row" key={row.id} style={{ "--segment-color": segmentColor(row.segmento_principal_id) } as React.CSSProperties}>
            <span className="hi-stripe"/>
            <span className="hi-main"><strong>{row.objeto}</strong><small><b className="hi-tag">{segmentName(row.segmento_principal_id)}</b>{row.orgao}{row.municipio ? ` · ${row.municipio}/${row.uf}` : ` · ${row.uf}`}</small></span>
            <span className="hi-fit"><span>Aderência <b>{row.aderencia_percentual}%</b></span><i><b style={{ width: `${row.aderencia_percentual}%` }}/></i></span>
            <span className={`hi-due ${left != null && left <= 3 ? "urgent" : ""}`}><b>{left == null ? "—" : left <= 0 ? "hoje" : `D+${left}`}</b><small>{fmtDate(row.data_encerramento)}</small></span>
          </Link>; })}</div> : <div className="hi-empty"><strong>Nenhuma licitação com {HIGH}% ou mais{segment ? " neste segmento" : ""}.</strong><span>{rows.length ? `Na base atual o maior valor é ${maxFit}%.` : "A base ainda não tem editais com aderência."} Novas coletas atualizam esta lista.</span></div>}
          <div className="home-go"><Link href="/oportunidades" className="button">Ver a lista geral em Oportunidades <ArrowRight size={13}/></Link></div>
        </div>
      </div>
    </section>}
  </div>;
}
