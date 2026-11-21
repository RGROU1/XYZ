"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { CATS, Err, PRIO, catOf, cv, days, due, fmtD, todayISO, useRadar } from "@/lib/client/radar";

const ALTA = 50;
const BANDS = [
  { k: "hi", l: "80% ou mais", a: PRIO, b: 100 },
  { k: "mid", l: "50% a 79%", a: ALTA, b: PRIO - 1 },
  { k: "lo", l: "1% a 49%", a: 1, b: ALTA - 1 },
] as const;
const today = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" }).format(new Date());

const addD = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" }).replace(".", "");
const bucket = (n: number) => (!n ? 0 : n <= 5 ? 1 : n <= 20 ? 2 : n <= 50 ? 3 : n <= 100 ? 4 : 5);
const WEEKS = 14;
const DL = ["Seg", "", "Qua", "", "Sex", "", "Dom"];

/** Agenda de encerramentos: quantos editais fecham em cada dia; escolha um atalho ou clique no primeiro e no último dia. */
function Agenda({ daily }: { daily: Record<string, number> }) {
  const router = useRouter();
  const t0 = todayISO();
  const start = addD(t0, -((new Date(`${t0}T12:00:00Z`).getUTCDay() + 6) % 7));
  const [range, setRange] = useState<{ from: string; to: string } | null>({ from: t0, to: addD(t0, 7) });
  const [pick, setPick] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const sum = (a: string, b: string) => Object.entries(daily).reduce((t, [d, n]) => t + (d >= a && d <= b ? n : 0), 0);
  const presets: Array<[string, number]> = [["Hoje", 0], ["3 dias", 3], ["7 dias", 7], ["15 dias", 15], ["30 dias", 30]];
  const shown = pick ? { from: hover && hover < pick ? hover : pick, to: hover && hover > pick ? hover : pick } : range;
  const last = addD(start, WEEKS * 7 - 1);
  const peaks = Object.entries(daily).filter(([d]) => d >= t0 && d <= last).sort((a, b) => b[1] - a[1]).slice(0, 2);
  function click(d: string) {
    if (!pick) { setPick(d); setHover(d); return; }
    setRange(d < pick ? { from: d, to: pick } : { from: pick, to: d }); setPick(null); setHover(null);
  }
  const months: Array<{ w: number; label: string }> = [];
  for (let w = 0; w < WEEKS; w += 1) { const label = new Date(`${addD(start, w * 7)}T12:00:00Z`).toLocaleDateString("pt-BR", { month: "short", timeZone: "UTC" }).replace(".", ""); if (!months.length || months[months.length - 1].label !== label) months.push({ w, label }); }
  return <div className="card agenda">
    <div className="card-h"><div><h2>Agenda de encerramentos</h2><small>Quantos editais da base fecham em cada dia. Escolha um atalho ou clique no primeiro e no último dia do período.</small></div>
      {peaks.length > 0 && <span className="src-note">Picos: {peaks.map(([d, n], i) => <span key={d}>{i ? " e " : ""}<b>{d.slice(8, 10)}/{d.slice(5, 7)} com {n}</b></span>)} editais</span>}</div>
    <div className="ag-body">
      <div className="ag-pre" role="group" aria-label="Atalhos de período">{presets.map(([label, n]) => { const r = { from: t0, to: addD(t0, n) }; const on = !pick && range?.from === r.from && range?.to === r.to;
        return <button key={label} type="button" aria-pressed={on} onClick={() => { setRange(r); setPick(null); setHover(null); }}><span>{label}</span><b>{sum(r.from, r.to)}</b></button>; })}</div>
      <div className="hm-wrap"><div className="hm" role="grid" aria-label="Calendário de encerramentos">
        <div/>{Array.from({ length: WEEKS }, (_, w) => <div className="ml" key={`m${w}`}>{months.find((m) => m.w === w)?.label ?? ""}</div>)}
        {DL.map((dl, r) => [<div className="dl" key={`d${r}`}>{dl}</div>, ...Array.from({ length: WEEKS }, (_, w) => {
          const d = addD(start, w * 7 + r); const n = daily[d] || 0;
          if (d < t0) return <span key={d} className="hc past" aria-hidden="true"/>;
          const inR = shown && d >= shown.from && d <= shown.to; const edge = shown && (d === shown.from || d === shown.to);
          return <button key={d} type="button" className={`hc ${inR ? "in" : ""} ${edge ? "edge" : ""} ${d === t0 ? "today" : ""}`} data-b={bucket(n)} title={`${fmtDay(d)}: ${n} ${n === 1 ? "edital encerra" : "editais encerram"}${d === t0 ? " (hoje)" : ""}`} aria-label={`${fmtDay(d)}, ${n} editais`} onMouseEnter={() => { if (pick) setHover(d); }} onClick={() => click(d)}>{n >= 100 ? <span className="pk">{n}</span> : null}</button>; })])}
      </div>
      <div className="hm-leg">menos <i data-b="0"/><i data-b="1"/><i data-b="2"/><i data-b="3"/><i data-b="4"/><i data-b="5"/> mais · 1 a 5 · 6 a 20 · 21 a 50 · 51 a 100 · mais de 100 editais por dia</div></div>
    </div>
    <div className="ag-f"><div className="sum">{pick ? <>Início em <b>{fmtDay(pick)}</b>. Agora clique no último dia.</> : range ? <><b>{range.from === range.to ? fmtDay(range.from) : `${fmtDay(range.from)} a ${fmtDay(range.to)}`}</b> · {sum(range.from, range.to)} editais encerram neste período</> : "Escolha um período"}</div>
      {range && !pick && <button className="btn primary" type="button" onClick={() => router.push(`/oportunidades?from=${range.from}&to=${range.to}&minScore=0`)}>Ver estes editais em Oportunidades &rarr;</button>}</div>
  </div>;
}

export default function HomePage() {
  const router = useRouter();
  const { data, error, loading, reload } = useRadar();
  const [seg, setSeg] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const bars = useMemo(() => CATS.map((c) => {
    const own = rows.filter((row) => row.segmento_principal_id === c.id);
    return { c, n: own.length, parts: BANDS.map((band) => ({ ...band, n: own.filter((row) => row.aderencia_percentual >= band.a && row.aderencia_percentual <= band.b).length })) };
  }).sort((p, q) => q.parts[0].n - p.parts[0].n || q.n - p.n), [rows]);
  const mx = Math.max(1, ...bars.map((bar) => bar.n));
  const hi = rows.filter((row) => row.aderencia_percentual >= PRIO);
  const hi7 = hi.filter((row) => { const d = days(row.data_encerramento); return d != null && d >= 0 && d <= 7; });
  const segs = new Set(hi.map((row) => row.segmento_principal_id)).size;
  const maxFit = rows.reduce((max, row) => Math.max(max, row.aderencia_percentual), 0);
  const list = hi.filter((row) => !seg || row.segmento_principal_id === seg).sort((a, b) => b.aderencia_percentual - a.aderencia_percentual || a.data_encerramento.localeCompare(b.data_encerramento));

  async function sync() {
    setSyncing(true); setSyncMsg(null);
    try {
      const response = await fetch("/api/ingestion/sync", { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`);
      setSyncMsg({ ok: true, text: `Coleta concluída: ${body.received ?? 0} recebidos, ${body.saved ?? 0} gravados. Painel atualizado.` });
      await reload();
    } catch (cause) { setSyncMsg({ ok: false, text: cause instanceof Error ? cause.message : "Falha na coleta." }); }
    finally { setSyncing(false); }
  }
  function openBar(id: string, a: number) {
    if (a >= PRIO) { setSeg(id); document.getElementById("relCard")?.scrollIntoView({ block: "start" }); return; }
    router.push(`/oportunidades?segments=${id}&minScore=${a}`);
  }

  return <section className="page">
    <div className="head">
      <div className="hbrand"><div className="eyebrow">Painel · {today}</div><h1>SisnacMed Licitações</h1><p className="sub">Buscador de licitações por palavras-chave: coleta automática no PNCP, classificação pelas palavras-chave definidas e banco de dados com os editais e seus documentos.</p></div>
      <div className="head-actions"><button className="btn" type="button" onClick={() => void sync()} disabled={syncing}>{syncing ? "Coletando…" : "Sincronizar agora"}</button></div>
    </div>
    {syncMsg && <div className={syncMsg.ok ? "okmsg" : "err"} role="status">{syncMsg.text}</div>}
    {error ? <Err message={error} onRetry={() => void reload()}/> : !data ? <div className="card loading">{loading ? "Carregando dados do banco…" : "Nenhum dado retornado."}</div> :
    <div className="card">
      <div className="card-h"><div><h2>{rows.length.toLocaleString("pt-BR")} editais com aderência, de {data.collected.toLocaleString("pt-BR")} coletados</h2><small>Editais por segmento e faixa de aderência, e a lista só das licitações de alta aderência. A lista geral fica em Oportunidades.</small></div></div>
      <div className="pk">
        <button type="button" onClick={() => setSeg(null)}><b>{hi.length}</b><span>editais com 80% ou mais</span><small>de {rows.length} com alguma aderência</small></button>
        <button type="button" className={hi7.length ? "hot" : ""} onClick={() => setSeg(null)}><b>{hi7.length}</b><span>encerram em até 7 dias</span><small>entre os de 80% ou mais</small></button>
        <button type="button" onClick={() => setSeg(null)}><b>{segs}<small style={{ fontSize: 16 }}> de {CATS.length}</small></b><span>segmentos com oportunidade</span><small>com pelo menos um edital de 80%+</small></button>
      </div>
      <div className="hsplit">
        <div className="hleft">
          <div className="hcap"><span>Por segmento</span></div>
          <div className="cv-wrap cv sw2"><div className="sb">{bars.map((bar) => <div className="sr" key={bar.c.id} style={cv(bar.c.id)}>
            <span className="sl"><i/>{bar.c.nome}</span>
            <div className="sbt">{bar.n ? bar.parts.filter((part) => part.n).map((part) => <button type="button" key={part.k} className={`sp ${part.k}`} style={{ width: `${(part.n / mx * 100).toFixed(2)}%` }} title={`${bar.c.nome}: ${part.n} ${part.n === 1 ? "edital" : "editais"} com ${part.l} de aderência. ${part.k === "hi" ? "Clique para ver na lista ao lado" : "Clique para ver em Oportunidades"}`} aria-label={`${bar.c.nome}: ${part.n} com ${part.l}`} onClick={() => openBar(bar.c.id, part.a)}>{part.n / mx > 0.06 ? part.n : ""}</button>) : <span className="s0">nenhum edital</span>}</div>
            <span className="sn"><b>{bar.parts[0].n}</b> com 80%+<small>{bar.n} no total</small></span>
          </div>)}</div></div>
          <div className="cv-leg"><span className="lgd"><i className="lsq"/>80% ou mais</span><span className="lgd"><i className="lsq" style={{ opacity: 0.55 }}/>50% a 79%</span><span className="lgd"><i className="lsq" style={{ opacity: 0.22 }}/>1% a 49%</span><span className="lgd">Cor = segmento · Tom mais forte = mais aderência</span></div>
          <p className="cv-note">{data.collected - rows.length > 0 ? `Os outros ${(data.collected - rows.length).toLocaleString("pt-BR")} editais coletados têm 0% de aderência e não entram no gráfico.` : ""}</p>
        </div>
        <div className="hright" id="relCard">
          <div className="hcap"><span>Alta aderência · 80% ou mais</span><span className="hsum2"><span><b>{list.length}</b> {list.length === 1 ? "edital" : "editais"}{seg ? ` · ${catOf(seg)?.nome}` : ""}</span>{seg && <button className="btn small" type="button" onClick={() => setSeg(null)}>Todos os segmentos</button>}</span></div>
          <div className="rel">{list.length ? list.map((row) => { const c = catOf(row.segmento_principal_id); const d = days(row.data_encerramento);
            return <Link className="rr" key={row.id} href={`/oportunidades/${row.id}`} style={{ ...cv(row.segmento_principal_id), color: "inherit", textDecoration: "none" }}>
              <span className="stripe"/>
              <div style={{ minWidth: 0 }}><h3>{row.objeto}</h3><div className="m">{c && <span className="tag" style={cv(c.id)}>{c.nome}</span>}<span>{row.orgao}</span><span>{row.municipio}</span></div></div>
              <div className="ad"><span>Aderência <b>{row.aderencia_percentual}%</b></span><div className="tr"><span style={{ width: `${row.aderencia_percentual}%` }}/></div></div>
              <span className="uf">{row.uf}</span>
              <span className={`due ${d != null && d <= 3 ? "hot" : ""}`}>{due(row.data_encerramento)}<br/><small>{fmtD(row.data_encerramento)}</small></span>
            </Link>; }) : <div className="hempty"><b>Nenhuma licitação com 80% ou mais{seg ? " neste segmento" : ""}.</b><span>{rows.length ? `Na base atual o maior valor é ${maxFit}%.` : "A base ainda não tem editais com aderência."} Novas coletas atualizam esta lista.</span></div>}</div>
          <div className="hgo"><Link className="btn" href="/oportunidades">Ver a lista geral em Oportunidades &rarr;</Link></div>
        </div>
      </div>
    </div>}
    {data && !error && <Agenda daily={data.daily ?? {}}/>}
  </section>;
}
