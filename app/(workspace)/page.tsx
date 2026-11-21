"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { CATS, Err, PRIO, catOf, cv, days, due, fmtD, isoBR, todayISO, useRadar } from "@/lib/client/radar";

const ALTA = 50;
const BANDS = [
  { k: "hi", l: "80% ou mais", a: PRIO, b: 100 },
  { k: "mid", l: "50% a 79%", a: ALTA, b: PRIO - 1 },
  { k: "lo", l: "1% a 49%", a: 1, b: ALTA - 1 },
] as const;
const today = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" }).format(new Date());

const addD = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" }).replace(".", "");
type CalRow = { id: string; uf: string | null; objeto: string; orgao: string; municipio: string | null; data_encerramento: string; aderencia_percentual: number; segmento_principal_id: string | null };
const SPANS = [7, 15, 30];
const MINS: Array<[number, string]> = [[PRIO, "80% ou mais"], [50, "50% ou mais"], [1, "Qualquer aderência"]];

/**
 * Calendário por estado: cada linha é um estado, cada coluna um dia, e a célula conta os editais
 * com a aderência escolhida (80% ou mais por padrão) que encerram naquele dia naquele estado.
 */
function UfCalendar({ rows }: { rows: CalRow[] }) {
  const router = useRouter();
  const t0 = todayISO();
  const [span, setSpan] = useState(15);
  const [min, setMin] = useState(PRIO);
  const [sel, setSel] = useState<{ uf: string | null; day: string | null } | null>(null);
  const days = Array.from({ length: span }, (_, i) => addD(t0, i));
  const last = days[days.length - 1];
  const inWin = rows.filter((row) => row.aderencia_percentual >= min && row.uf).map((row) => ({ ...row, day: isoBR(row.data_encerramento) })).filter((row) => row.day >= t0 && row.day <= last);
  const grid = new Map<string, number>(); const byUf = new Map<string, number>(); const byDay = new Map<string, number>();
  inWin.forEach((row) => { const k = `${row.uf}|${row.day}`; grid.set(k, (grid.get(k) ?? 0) + 1); byUf.set(row.uf!, (byUf.get(row.uf!) ?? 0) + 1); byDay.set(row.day, (byDay.get(row.day) ?? 0) + 1); });
  const ufs = [...byUf.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([uf]) => uf);
  const peak = Math.max(1, ...grid.values());
  const level = (n: number) => (!n ? 0 : Math.min(4, Math.ceil((n / peak) * 4)));
  const picked = inWin.filter((row) => sel && (!sel.uf || row.uf === sel.uf) && (!sel.day || row.day === sel.day)).sort((a, b) => b.aderencia_percentual - a.aderencia_percentual);
  const best = rows.reduce((m, row) => Math.max(m, row.aderencia_percentual), 0);
  const label = sel ? [sel.uf, sel.day ? fmtDay(sel.day) : null].filter(Boolean).join(" · ") : "";
  const toOpps = () => { const q = new URLSearchParams({ minScore: String(min) }); if (sel?.uf) q.set("ufs", sel.uf); q.set("from", sel?.day ?? t0); q.set("to", sel?.day ?? last); router.push(`/oportunidades?${q}`); };
  return <div className="card ucal">
    <div className="card-h"><div><h2>Calendário por estado</h2><small>Editais com {MINS.find((m) => m[0] === min)?.[1].toLowerCase()} de aderência que encerram em cada dia, por estado. Clique numa célula, num estado ou num dia.</small></div>
      <div className="uc-ctl">
        <div className="modes" role="group" aria-label="Período">{SPANS.map((n) => <button key={n} type="button" aria-pressed={span === n} onClick={() => { setSpan(n); setSel(null); }}>{n} dias</button>)}</div>
        <select className="select" aria-label="Aderência mínima" value={min} onChange={(e) => { setMin(Number(e.target.value)); setSel(null); }}>{MINS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </div></div>
    {!ufs.length ? <div className="hempty" style={{ margin: 18 }}><b>Nenhum edital com {MINS.find((m) => m[0] === min)?.[1].toLowerCase()} encerra nos próximos {span} dias.</b><span>{best ? `Na base atual a maior aderência é ${best}%.` : "A base ainda não tem editais com aderência."}{min > 1 ? " Troque o filtro de aderência acima para ver os demais." : ""}</span></div> :
    <div className="uc-wrap"><table className="uc" role="grid">
      <thead><tr><th className="uc-c"><button type="button" className={!sel ? "on" : ""} onClick={() => setSel(null)}>UF</button></th>{days.map((d) => { const wd = new Date(`${d}T12:00:00Z`).getUTCDay(); return <th key={d} className={`${d === t0 ? "today" : ""} ${wd === 0 || wd === 6 ? "we" : ""}`}><button type="button" className={sel && !sel.uf && sel.day === d ? "on" : ""} onClick={() => setSel({ uf: null, day: d })} title={`${fmtDay(d)}: ${byDay.get(d) ?? 0} editais`}><small>{"DSTQQSS"[wd]}</small>{d.slice(8, 10)}</button></th>; })}<th className="uc-t">Total</th></tr></thead>
      <tbody>{ufs.map((uf) => <tr key={uf}><th className="uc-c"><button type="button" className={sel && sel.uf === uf && !sel.day ? "on" : ""} onClick={() => setSel({ uf, day: null })}>{uf}</button></th>
        {days.map((d) => { const n = grid.get(`${uf}|${d}`) ?? 0; const on = sel && sel.uf === uf && sel.day === d; const lit = sel && ((sel.uf === uf && !sel.day) || (!sel.uf && sel.day === d));
          return <td key={d}>{n ? <button type="button" className={`uc-x ${on ? "on" : ""} ${lit ? "lit" : ""}`} data-l={level(n)} title={`${uf}, ${fmtDay(d)}: ${n} ${n === 1 ? "edital" : "editais"}`} aria-label={`${uf}, ${fmtDay(d)}: ${n} editais`} onClick={() => setSel(on ? null : { uf, day: d })}>{n}</button> : <span className={`uc-x ${lit ? "lit" : ""}`}/>}</td>; })}
        <td className="uc-t">{byUf.get(uf)}</td></tr>)}</tbody>
      <tfoot><tr><th className="uc-c">Total</th>{days.map((d) => <td key={d} className="uc-t">{byDay.get(d) || ""}</td>)}<td className="uc-t"><b>{inWin.length}</b></td></tr></tfoot>
    </table></div>}
    {ufs.length > 0 && <div className="ag-f"><div className="sum">{sel ? <><b>{label}</b> · {picked.length} {picked.length === 1 ? "edital" : "editais"}</> : <><b>{inWin.length}</b> editais em {ufs.length} {ufs.length === 1 ? "estado" : "estados"} nos próximos {span} dias</>}</div>
      <button className="btn primary" type="button" onClick={toOpps}>Ver em Oportunidades &rarr;</button></div>}
    {sel && picked.length > 0 && <div className="uc-list">{picked.slice(0, 8).map((row) => <Link key={row.id} href={`/oportunidades/${row.id}`} className="uc-it" style={cv(row.segmento_principal_id)}><span className="stripe"/><span className="uc-o">{row.objeto}</span><small>{row.orgao} · {row.municipio}/{row.uf} · encerra {fmtDay(row.day)}</small><b>{row.aderencia_percentual}%</b></Link>)}{picked.length > 8 && <small className="uc-more">e mais {picked.length - 8} em Oportunidades</small>}</div>}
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
    {data && !error && <UfCalendar rows={rows as CalRow[]}/>}
  </section>;
}
