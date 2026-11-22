"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { CATS, Err, PRIO, REGS, ST, UFS, brl, catOf, cv, days, fmtD, fmtHM, modN, norm, todayISO, useRadar } from "@/lib/client/radar";

type Opp = { id: string; numero_edital: string; orgao: string; uf: string; municipio?: string; objeto: string; valor_estimado?: number | null; modalidade?: string | null; aderencia_percentual: number; segmento_principal_id: string | null; termos_encontrados: string[] | null; data_encerramento: string; status_triagem: string };
type Result = { data: Opp[]; total: number; page: number; pages: number };
type Period = { from: string; to: string } | null;

const addD = (s: string, n: number) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtS = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
const ufsOf = (r: string, counts: Record<string, number>) => Object.keys(UFS).filter((u) => UFS[u][1] === r).sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0));
const CAL = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>;
const CHEV = <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m6 9 6 6 6-6"/></svg>;
const IC = <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m9 6 6 6-6 6"/></svg>;

function presets(t0: string): Array<[string, Period]> {
  const months: Array<[string, Period]> = [];
  for (let k = 1; k <= 2; k += 1) {
    const d = new Date(`${t0.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + k);
    const end = new Date(d); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0);
    const label = d.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
    months.push([label[0].toUpperCase() + label.slice(1), { from: d.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) }]);
  }
  return [["Qualquer prazo", null], ["Encerram hoje", { from: t0, to: t0 }], ["Até 3 dias", { from: t0, to: addD(t0, 3) }], ["Próximos 7 dias", { from: t0, to: addD(t0, 7) }], ["Próximos 15 dias", { from: t0, to: addD(t0, 15) }], ["Próximos 30 dias", { from: t0, to: addD(t0, 30) }], ...months];
}

function OppsInner() {
  const router = useRouter();
  const { data: shared } = useRadar();
  const counts = useMemo(() => shared?.ufCounts ?? {}, [shared]);
  const daily = useMemo(() => shared?.daily ?? {}, [shared]);
  const total = shared?.collected ?? 0;
  const t0 = todayISO();

  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [onlyFit, setOnlyFit] = useState(true);
  const [minScore, setMinScore] = useState(1);
  const [hideDesc, setHideDesc] = useState(true);
  const [loc, setLoc] = useState<string[]>([]);
  const [per, setPer] = useState<Period>(null);
  const [view, setView] = useState<"tab" | "col">("tab");
  const [sort, setSort] = useState<{ k: "ad" | "enc" | "val"; d: 1 | -1 }>({ k: "ad", d: -1 });
  const [rows, setRows] = useState<Opp[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const s = (p.get("segments") || "").split(",").filter((v) => CATS.some((c) => c.id === v)); setSel(s);
    if (p.has("minScore")) { const n = Number(p.get("minScore")); if (Number.isInteger(n) && n >= 0 && n <= 100) { setMinScore(n); setOnlyFit(n > 0); } }
    const ufp = (p.get("ufs") || "").split(",").map((v) => v.trim().toUpperCase()).filter((v) => v in UFS); if (ufp.length) setLoc(ufp);
    const from = p.get("from"), to = p.get("to"), isDay = (v: string | null) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
    if (isDay(from) && isDay(to) && from! <= to!) setPer({ from: from!, to: to! });
    setReady(true);
  }, []);
  // a barra lateral muda os parâmetros da URL sem remontar a página
  const segParam = useSearchParams().get("segments") ?? "";
  useEffect(() => { if (!ready) return; const s = segParam.split(",").filter((v) => CATS.some((c) => c.id === v)); setSel((cur) => cur.join() === s.join() ? cur : s); }, [segParam, ready]);

  const score = onlyFit ? Math.max(1, minScore) : 0;
  useEffect(() => { setPage(1); }, [q, sel, score, loc, per]);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError("");
      const params = new URLSearchParams({ page: String(page), pageSize: "50", minScore: String(score) });
      if (q.trim()) params.set("search", q.trim());
      if (sel.length) params.set("segments", sel.join(","));
      if (loc.length) params.set("ufs", loc.join(","));
      if (per) { params.set("fromDate", per.from); params.set("toDate", per.to); }
      try {
        const response = await fetch(`/api/opportunities?${params}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`);
        setResult(body as Result); setRows((cur) => page === 1 ? body.data : [...cur, ...body.data]);
      } catch (cause) { if (!controller.signal.aborted) { setResult(null); setRows([]); setError(cause instanceof Error ? cause.message : "Erro ao buscar oportunidades."); } }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [ready, page, q, sel, score, loc, per]);

  function toggleSeg(id: string) {
    const next = sel.includes(id) ? sel.filter((v) => v !== id) : [...sel, id];
    setSel(next);
    router.replace(next.length ? `/oportunidades?segments=${next.join(",")}${onlyFit ? "&minScore=1" : ""}` : "/oportunidades", { scroll: false });
  }

  const list = useMemo(() => {
    const val = (o: Opp) => sort.k === "enc" ? o.data_encerramento : sort.k === "val" ? (o.valor_estimado || 0) : o.aderencia_percentual;
    return rows.filter((o) => !hideDesc || o.status_triagem !== "descartada").sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * sort.d || a.data_encerramento.localeCompare(b.data_encerramento));
  }, [rows, hideDesc, sort]);

  /* ---------- Local ---------- */
  const [locOpen, setLocOpen] = useState(false);
  const [locQ, setLocQ] = useState("");
  const [openRegs, setOpenRegs] = useState<string[]>([]);
  const [hlReg, setHlReg] = useState<string | null>(null);
  const [hlUf, setHlUf] = useState<string | null>(null);
  const locRef = useRef<HTMLDivElement>(null);
  const nOf = (us: string[]) => us.reduce((a, u) => a + (counts[u] ?? 0), 0);
  const regState = (r: string) => { const us = ufsOf(r, counts); const k = us.filter((u) => loc.includes(u)).length; return k === 0 ? "none" : k === us.length ? "all" : "some"; };
  const locParts = () => { const out: Array<{ t: string; k: "r" | "u"; v: string; title?: string }> = []; REGS.forEach((r) => { const st = regState(r); if (st === "all") out.push({ t: r, k: "r", v: r }); else if (st === "some") ufsOf(r, counts).filter((u) => loc.includes(u)).forEach((u) => out.push({ t: u, k: "u", v: u, title: UFS[u][0] })); }); return out; };
  const locSummary = () => { if (!loc.length) return "Brasil inteiro"; const p = locParts(); return p.length <= 3 ? p.map((x) => x.t).join(" + ") : `${p.slice(0, 2).map((x) => x.t).join(" + ")} e mais ${p.length - 2}`; };
  const locTot = loc.length ? nOf(loc) : total;
  function toggleLo(k: string) {
    if (k === "br") { setLoc([]); return; }
    const [t, v] = k.split(":");
    setLoc((cur) => {
      let next: string[];
      if (t === "r") { const us = ufsOf(v, counts); const all = us.every((u) => cur.includes(u)); next = all ? cur.filter((u) => !us.includes(u)) : Array.from(new Set([...cur, ...us])); }
      else next = cur.includes(v) ? cur.filter((u) => u !== v) : [...cur, v];
      return next.length === Object.keys(UFS).length ? [] : next;
    });
  }
  /* ---------- Período ---------- */
  const [perOpen, setPerOpen] = useState(false);
  const [psel, setPsel] = useState<string | null>(null);
  const [phov, setPhov] = useState<string | null>(null);
  const [pmon, setPmon] = useState(0);
  const perRef = useRef<HTMLDivElement>(null);
  const PRE = presets(t0);
  const sumRange = (a: string, b: string) => Object.entries(daily).reduce((t, [d, n]) => t + (d >= a && d <= b ? n : 0), 0);
  const perLabel = (p: Period) => { if (!p) return "Qualquer prazo"; const m = PRE.find(([, v]) => v && v.from === p.from && v.to === p.to); if (m) return m[0]; return p.from === p.to ? `Encerram em ${fmtS(p.from)}` : `${fmtS(p.from)} a ${fmtS(p.to)}`; };
  const cur = psel ? { from: psel, to: phov && phov >= psel ? phov : psel } : per;

  useEffect(() => {
    const close = (e: MouseEvent) => { if (locOpen && locRef.current && !locRef.current.contains(e.target as Node)) setLocOpen(false); if (perOpen && perRef.current && !perRef.current.contains(e.target as Node)) setPerOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setLocOpen(false); setPerOpen(false); } };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [locOpen, perOpen]);

  const lq = norm(locQ.trim());
  const mxLog = Math.log(Math.max(2, ...Object.values(counts)) + 1);
  const months = [0, 1].map((k) => { const base = new Date(`${t0.slice(0, 7)}-01T12:00:00Z`); base.setUTCMonth(base.getUTCMonth() + pmon + k); return base; });

  const sortBtn = (key: "ad" | "enc" | "val", label: string, right = false) => <button type="button" className={right ? "r" : ""} aria-sort={sort.k === key ? (sort.d < 0 ? "descending" : "ascending") : undefined} onClick={() => setSort((s) => s.k === key ? { k: key, d: (s.d * -1) as 1 | -1 } : { k: key, d: key === "enc" ? 1 : -1 })}>{label}{sort.k === key ? (sort.d < 0 ? " ↓" : " ↑") : ""}</button>;
  const open = (id: string) => router.push(`/oportunidades/${id}`);
  const keyOpen = (id: string) => (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(id); } };

  return <section className="page">
    <div className="head"><div><div className="eyebrow">Triagem</div><h1>Oportunidades</h1><p className="sub">Filtre por categoria, região e texto. Cada cor identifica uma categoria em todo o Radar.</p></div>
      <div className="modes" role="group" aria-label="Forma de exibir"><button type="button" aria-pressed={view === "tab"} onClick={() => setView("tab")}>Tabela</button><button type="button" aria-pressed={view === "col"} onClick={() => setView("col")}>Colunas por categoria</button></div></div>
    <div className="card">
      <div className="filters">
        <input className="input" type="search" placeholder="Buscar objeto, órgão ou número do edital" aria-label="Buscar" value={q} onChange={(e) => setQ(e.target.value)}/>
        <div className="loc" ref={locRef}>
          <button className="loc-btn" type="button" aria-haspopup="dialog" aria-expanded={locOpen} onClick={() => { setLocOpen(!locOpen); setPerOpen(false); }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg><span className="lt">{locSummary()}</span><em>{locTot}</em>{CHEV}</button>
          {locOpen && <div className="loc-pop" role="dialog" aria-label="Escolher regiões e estados">
            <div className="loc-l"><input className="input" type="search" placeholder="Buscar estado, sigla ou região" aria-label="Buscar estado ou região" autoComplete="off" autoFocus value={locQ} onChange={(e) => setLocQ(e.target.value)}/>
              <div className="loc-opts" onMouseLeave={() => { setHlReg(null); setHlUf(null); }}>
                {!lq && <div className="lo br" role="checkbox" aria-checked={!loc.length} tabIndex={0} onClick={() => toggleLo("br")}><span className="cb rad" data-v={loc.length ? "none" : "all"}/><b>Brasil inteiro</b><small>{total}</small><span/></div>}
                {REGS.map((r) => { const us = ufsOf(r, counts); const match = lq ? us.filter((u) => norm(`${UFS[u][0]} ${u}`).includes(lq) || norm(r).includes(lq)) : us; if (lq && !match.length) return null; const opened = Boolean(lq) || openRegs.includes(r); const st = regState(r);
                  return <div key={r}>
                    <div className="lo" role="checkbox" aria-checked={st === "all" ? true : st === "some" ? "mixed" : false} tabIndex={0} onMouseEnter={() => { setHlReg(r); setHlUf(null); }} onClick={() => toggleLo(`r:${r}`)}><span className="cb" data-v={st}/><b>{r}</b><small>{nOf(us)}</small><button className="exp" type="button" aria-expanded={opened} aria-label={`Ver estados de ${r}`} onClick={(e) => { e.stopPropagation(); setOpenRegs((cur) => cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r]); }}>{IC}</button></div>
                    {opened && match.map((u) => <div key={u} className="lo st2" role="checkbox" aria-checked={loc.includes(u)} tabIndex={0} onMouseEnter={() => { setHlUf(u); setHlReg(null); }} onClick={() => toggleLo(`u:${u}`)}><span className="cb" data-v={loc.includes(u) ? "all" : "none"}/><span>{UFS[u][0]} <span className="proto">{u}</span></span><small>{counts[u] ?? 0}</small><span/></div>)}
                  </div>; })}
              </div></div>
            <div className="loc-r"><div className="h"><span>Mapa de editais</span><span>{locTot} editais</span></div>
              <div className={`tmap ${loc.length ? "has" : ""}`}>{Object.entries(UFS).map(([u, [nm, r, row, col]]) => { const n = counts[u] ?? 0; const h = Math.round(8 + Math.log(n + 1) / mxLog * 80);
                return <button key={u} type="button" className={`tile2 ${loc.includes(u) ? "on" : ""} ${h > 55 ? "dark" : ""} ${(hlReg === r || hlUf === u) ? "hl" : ""}`} style={{ gridRow: row + 1, gridColumn: col + 1, ["--h" as string]: `${h}%` }} title={`${nm}: ${n} editais`} aria-pressed={loc.includes(u)} onClick={() => toggleLo(`u:${u}`)}>{u}</button>; })}</div>
              <div className="legend2">menos <i/> mais editais</div><p className="proto" style={{ margin: 0, textAlign: "center" }}>Clique num estado para incluir ou tirar</p></div>
            <div className="loc-f"><div className="sum">{locParts().length ? locParts().map((x) => <button key={`${x.k}${x.v}`} className="pick" type="button" title={`Tirar ${x.title || x.t}`} onClick={() => setLoc((curr) => curr.filter((u) => !(x.k === "r" ? ufsOf(x.v, counts) : [x.v]).includes(u)))}>{x.t}<span aria-hidden="true">×</span></button>) : "Mostrando o Brasil inteiro"}</div>
              <button className="btn" type="button" onClick={() => setLoc([])}>Limpar</button><button className="btn primary" type="button" onClick={() => setLocOpen(false)}>Ver {locTot} editais</button></div>
          </div>}
        </div>
        <div className="per" ref={perRef}>
          <button className="loc-btn" type="button" aria-haspopup="dialog" aria-expanded={perOpen} onClick={() => { setPerOpen(!perOpen); setLocOpen(false); setPsel(null); }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg><span className="lt">{perLabel(per)}</span>{CHEV}</button>
          {perOpen && <div className="per-pop" role="dialog" aria-label="Escolher período de encerramento">
            <div className="presets">{PRE.map(([label, v]) => { const on = (!v && !cur) || (v && cur && v.from === cur.from && v.to === cur.to); return <button key={label} type="button" aria-pressed={Boolean(on)} onClick={() => { setPer(v); setPsel(null); }}>{label}<small>{v ? sumRange(v.from, v.to) : total}</small></button>; })}</div>
            <div className="cal"><div className="cal-nav"><button type="button" aria-label="Mês anterior" disabled={pmon <= 0} onClick={() => setPmon((m) => Math.max(0, m - 1))}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m15 6-6 6 6 6"/></svg></button><b>Data de encerramento das propostas</b><button type="button" aria-label="Próximo mês" disabled={pmon >= 2} onClick={() => setPmon((m) => Math.min(2, m + 1))}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m9 6 6 6-6 6"/></svg></button></div>
              <div className="months">{months.map((m) => { const y = m.getUTCFullYear(), mo = m.getUTCMonth(); const first = (new Date(Date.UTC(y, mo, 1)).getUTCDay() + 6) % 7; const nd = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate(); const label = m.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
                return <div className="mo" key={`${y}-${mo}`}><h5>{label[0].toUpperCase() + label.slice(1)}</h5><div className="mg">{["S", "T", "Q", "Q", "S", "S", "D"].map((x, i) => <span className="wd" key={i}>{x}</span>)}{Array.from({ length: first }, (_, i) => <span key={`b${i}`}/>)}
                  {Array.from({ length: nd }, (_, i) => { const ds = `${y}-${String(mo + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`; const n = daily[ds] || 0; const past = ds < t0; const inR = cur && ds >= cur.from && ds <= cur.to; const edge = cur && (ds === cur.from || ds === cur.to); const b = !n ? 0 : n <= 5 ? 1 : n <= 20 ? 2 : n <= 50 ? 3 : n <= 100 ? 4 : 5;
                    return <button key={ds} type="button" className={`dd ${inR ? "in" : ""} ${edge ? "edge" : ""} ${ds === t0 ? "today" : ""}`} disabled={past} style={{ ["--o" as string]: n ? Math.min(1, 0.25 + b * 0.15) : 0 }} aria-label={`${fmtS(ds)}, ${n} editais`} onMouseEnter={() => { if (psel) setPhov(ds); }} onClick={() => { if (!psel) { setPsel(ds); setPhov(ds); } else { setPer(ds < psel ? { from: ds, to: psel } : { from: psel, to: ds }); setPsel(null); } }}><span>{i + 1}</span><small>{n || ""}</small><i/></button>; })}
                </div></div>; })}</div>
              <p className="proto" style={{ margin: 0 }}>Clique no primeiro e no último dia. O número abaixo de cada dia é a quantidade de editais que encerram nele.</p></div>
            <div className="per-f"><div className="sum">{psel ? <>Início em <b>{fmtS(psel)}</b>. Agora clique no último dia.</> : cur ? <><b>{perLabel(cur)}</b> · {sumRange(cur.from, cur.to)} editais na base encerram neste período</> : "Mostrando editais com qualquer prazo"}</div>
              <button className="btn" type="button" onClick={() => { setPer(null); setPsel(null); }}>Limpar</button><button className="btn primary" type="button" onClick={() => setPerOpen(false)}>Aplicar</button></div>
          </div>}
        </div>
        <label className="proto"><input type="checkbox" checked={onlyFit} onChange={(e) => { setOnlyFit(e.target.checked); if (e.target.checked && minScore < 1) setMinScore(1); }}/> Só com aderência{onlyFit && minScore > 1 ? ` (${minScore}%+)` : ""}</label>
        <label className="proto"><input type="checkbox" checked={hideDesc} onChange={(e) => setHideDesc(e.target.checked)}/> Ocultar descartadas</label>
      </div>
      <div className="filters" style={{ paddingTop: 0 }}><div className="chips">{CATS.map((c) => <button key={c.id} className="chip" type="button" aria-pressed={sel.includes(c.id)} style={cv(c.id)} onClick={() => toggleSeg(c.id)}><span className="dot"/>{c.nome}</button>)}</div></div>
    </div>

    {error ? <Err message={error}/> : !result && loading ? <div className="card loading">Consultando o banco…</div> : !list.length ? <div className="card empty">{loading ? "Consultando o banco…" : "Nenhum edital com esses filtros. Remova uma categoria, amplie o local ou o prazo."}</div>
      : view === "tab" ? <div className="card otab">
        <div className="oth">{sortBtn("enc", "Encerramento")}<span>Nº / Modalidade</span><span>Órgão</span><span>Objeto</span>{sortBtn("ad", "Aderência")}<span>Status</span>{sortBtn("val", "Valor estimado", true)}</div>
        {list.map((o) => { const c = catOf(o.segmento_principal_id); const d = days(o.data_encerramento); const na = o.valor_estimado == null || o.valor_estimado <= 1; const st = ST[o.status_triagem] ?? ST.nova;
          return <div key={o.id} className={`otr ${o.status_triagem === "descartada" ? "is-desc" : ""}`} role="link" tabIndex={0} style={cv(o.segmento_principal_id)} onClick={() => open(o.id)} onKeyDown={keyOpen(o.id)}>
            <div className={`o-dt ${d != null && d <= 3 ? "hot" : ""}`}><b>{fmtD(o.data_encerramento)}</b><small>{d == null ? "—" : d <= 0 ? "Encerra hoje" : `D+${d}`}{fmtHM(o.data_encerramento) ? ` · ${fmtHM(o.data_encerramento)}` : ""}</small></div>
            <div className="o-num"><b>{o.numero_edital}</b><small>{modN(o.modalidade)}</small></div>
            <div className="o-org"><b title={o.orgao}>{o.orgao}</b><small>{o.municipio} · {o.uf}</small></div>
            <div className="o-obj">{o.objeto}</div>
            <div className="o-ad"><span>{c ? c.nome : "Sem categoria"} · <b>{o.aderencia_percentual}%</b></span><div className="tr"><span style={{ width: `${Math.max(o.aderencia_percentual, 2)}%` }}/></div></div>
            <div className="o-st"><span className={`st ${st.cls}`}>{st.one}</span></div>
            <div className={`o-val r ${na ? "na" : ""}`}>{na ? "Não informado" : brl(o.valor_estimado)}</div>
          </div>; })}
      </div>
      : <div className="pboard">{[...CATS.map((c) => ({ c: { id: c.id as string | null, nome: c.nome }, l: list.filter((o) => o.segmento_principal_id === c.id) })), { c: { id: null, nome: "Sem categoria" }, l: list.filter((o) => !catOf(o.segmento_principal_id)) }].filter((x) => x.l.length).map(({ c, l }) =>
        <section className="pcol" key={c.id ?? "none"} style={cv(c.id)} aria-label={c.nome}><div className="pch"><i/>{c.nome}<em>{l.length}</em></div>
          {[...l].sort((a, b) => b.aderencia_percentual - a.aderencia_percentual || a.data_encerramento.localeCompare(b.data_encerramento)).map((o) => { const d = days(o.data_encerramento); const na = o.valor_estimado == null || o.valor_estimado <= 1; const st = ST[o.status_triagem] ?? ST.nova;
            return <div key={o.id} className={`pcard ${o.status_triagem === "descartada" ? "is-desc" : ""}`} role="link" tabIndex={0} style={cv(o.segmento_principal_id)} title="Abrir edital" onClick={() => open(o.id)} onKeyDown={keyOpen(o.id)}>
              <div className="porg">{o.orgao}</div>
              <div className="pchips"><span className={`pchip ${o.aderencia_percentual >= PRIO ? "hi" : "dk"}`}>{o.aderencia_percentual}% aderência</span>{o.modalidade && <span className="pchip">{modN(o.modalidade)}</span>}<span className="pchip">{st.one}</span>{o.termos_encontrados?.[0] && <span className="pchip">{o.termos_encontrados[0]}</span>}</div>
              <h4>{o.objeto}</h4>
              <div className="ploc">{o.municipio}/{o.uf} · nº {o.numero_edital}</div>
              <div className="pfoot"><span className={`pdate ${d != null && d <= 3 ? "hot" : ""}`}>{CAL}<b>{fmtD(o.data_encerramento)}</b>{d == null ? "" : d <= 0 ? "hoje" : `D+${d}`}</span><span className={`pval ${na ? "na" : ""}`}>{na ? "Valor não informado" : brl(o.valor_estimado)}</span></div>
            </div>; })}
        </section>)}</div>}
    {result && <div className="more"><span className="proto" style={{ marginRight: 12 }}>{rows.length.toLocaleString("pt-BR")} de {result.total.toLocaleString("pt-BR")} editais carregados</span>{page < result.pages && <button className="btn" type="button" disabled={loading} onClick={() => setPage((p) => p + 1)}>{loading ? "Carregando…" : "Carregar mais"}</button>}</div>}
  </section>;
}

export default function OpportunitiesPage() { return <Suspense fallback={<section className="page"><div className="card loading">Carregando…</div></section>}><OppsInner/></Suspense>; }
