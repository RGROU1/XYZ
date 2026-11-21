"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, Plus, Search, Target, Upload, X } from "lucide-react";
import { Err as ApiError } from "@/lib/client/radar";
import { SEGMENTS } from "@/lib/shared/constants";

type Kind = "ancora" | "contexto" | "exclusao";
type Term = { id: string; grupo_vocabulario_id: string; termo: string; ativo: boolean; peso: number; origem: string; tipo: Kind; created_at: string };
type TermResponse = { terms: Term[]; limits: Record<string, { used: number; maximum: number }> };

/** Tipos do termo, com o nome usado na tela. */
const KINDS: Array<{ id: Kind; label: string; hint: string }> = [
  { id: "ancora", label: "Encontrar", hint: "Prova que o edital pede o produto" },
  { id: "contexto", label: "Reforçar", hint: "Soma pontos só junto com um termo Encontrar" },
  { id: "exclusao", label: "Excluir", hint: "Zera a aderência do segmento quando aparece" },
];

export default function TermsMapPage() {
  const [group, setGroup] = useState<string>(SEGMENTS[0].id);
  const [data, setData] = useState<TermResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState<Kind>("ancora");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => { const initial = new URLSearchParams(window.location.search).get("group"); if (initial && SEGMENTS.some((item) => item.id === initial)) setGroup(initial); }, []);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/terms?group=${encodeURIComponent(group)}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`);
      setData(body as TermResponse);
    } catch (cause) { setData(null); setError(cause instanceof Error ? cause.message : "Falha ao carregar o vocabulário."); }
    finally { setLoading(false); }
  }, [group]);
  useEffect(() => { void load(); }, [load]);

  const call = async (url: string, init: RequestInit) => { const response = await fetch(url, init); const body = await response.json().catch(() => ({})); if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`); return body as Record<string, unknown>; };
  const segment = SEGMENTS.find((item) => item.id === group) ?? SEGMENTS[0];
  const limit = data?.limits[group];
  const visible = useMemo(() => { const needle = filter.trim().toLocaleLowerCase("pt-BR"); return (data?.terms ?? []).filter((item) => !needle || item.termo.toLocaleLowerCase("pt-BR").includes(needle)); }, [data, filter]);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const value = term.trim(); if (!value) return;
    setBusy("add"); setNotice(null);
    try { await call("/api/terms", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ group, term: value, tipo: kind, weight: 1 }) }); setTerm(""); await load(); }
    catch (cause) { setNotice({ ok: false, text: cause instanceof Error ? cause.message : "Não foi possível adicionar o termo." }); }
    finally { setBusy(null); }
  }
  async function rescore() {
    setBusy("rescore"); setNotice(null);
    try { const r = await call("/api/terms/rescore", { method: "POST" }); setNotice({ ok: true, text: `Aderência recalculada com ${r.terms} termos ativos: ${r.updated} de ${r.total} editais mudaram; ${r.withScore} têm alguma aderência.` }); }
    catch (cause) { setNotice({ ok: false, text: cause instanceof Error ? cause.message : "Não foi possível recalcular a aderência." }); }
    finally { setBusy(null); }
  }
  async function toggle(item: Term) {
    setBusy(item.id); setNotice(null);
    try { await call(`/api/terms/${encodeURIComponent(item.id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ativo: !item.ativo }) }); setData((current) => current && { ...current, terms: current.terms.map((entry) => entry.id === item.id ? { ...entry, ativo: !item.ativo } : entry) }); }
    catch (cause) { setNotice({ ok: false, text: cause instanceof Error ? cause.message : "Não foi possível alterar o termo." }); }
    finally { setBusy(null); }
  }
  async function remove(item: Term) {
    if (!window.confirm(`Excluir o termo “${item.termo}”?`)) return;
    setBusy(item.id); setNotice(null);
    try { await call(`/api/terms/${encodeURIComponent(item.id)}`, { method: "DELETE" }); setData((current) => current && { ...current, terms: current.terms.filter((entry) => entry.id !== item.id) }); }
    catch (cause) { setNotice({ ok: false, text: cause instanceof Error ? cause.message : "Não foi possível excluir o termo." }); }
    finally { setBusy(null); }
  }
  async function importFile(file: File) {
    setBusy("import"); setNotice(null);
    try {
      const form = new FormData(); form.set("group", group); form.set("file", file);
      const body = await call("/api/terms/import", { method: "POST", body: form });
      setNotice({ ok: true, text: `Importação concluída: ${String(body.imported ?? 0)} termos importados, ${String(body.invalid ?? 0)} ignorados.` });
      await load();
    } catch (cause) { setNotice({ ok: false, text: cause instanceof Error ? cause.message : "Não foi possível importar o arquivo." }); }
    finally { setBusy(null); if (fileInput.current) fileInput.current.value = ""; }
  }

  return <section className="page">
    <nav className="nt-tabs" aria-label="Categorias">{SEGMENTS.map((item) => <button type="button" key={item.id} aria-pressed={item.id === group} style={{ "--cc": `var(--c-${item.id})` } as React.CSSProperties} onClick={() => { setGroup(item.id); setFilter(""); setNotice(null); }}><i/>{item.name}</button>)}</nav>
    <section className="nt-panel" style={{ "--cc": `var(--c-${segment.id})` } as React.CSSProperties}>
      <header className="nt-head">
        <div><div className="eyebrow">Mapa de termos</div><h1>{segment.name}</h1><p>Termos amplos ampliam a descoberta e podem gerar mais resultados sem interesse.</p></div>
        <div className="nt-hact"><button type="button" className="btn small" disabled={busy === "rescore"} onClick={() => void rescore()} title="Aplica o vocabulário atual a todos os editais já coletados">{busy === "rescore" ? "Recalculando…" : "Recalcular aderência"}</button><span className="nt-icon" aria-hidden="true"><Target size={22} strokeWidth={1.6}/></span></div>
      </header>
      <form className="nt-add" onSubmit={(event) => void add(event)}>
        <input className="input" maxLength={200} aria-label="Novo termo ou expressão" placeholder="Digite um novo termo ou expressão…" value={term} onChange={(event) => setTerm(event.target.value)}/>
        <select className="select" aria-label="O que o termo faz" value={kind} onChange={(event) => setKind(event.target.value as Kind)} title={KINDS.find((item) => item.id === kind)?.hint}>{KINDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
        <button className="nt-btn" type="submit" disabled={busy === "add" || !term.trim() || Boolean(limit && limit.used >= limit.maximum)}><Plus size={16}/> Adicionar</button>
      </form>
      <div className="nt-tools">
        <label className="nt-filter"><Search size={15}/><input aria-label="Filtrar termos desta categoria" placeholder="Filtrar termos desta categoria" value={filter} onChange={(event) => setFilter(event.target.value)}/></label>
        <span className="nt-meta">{loading ? "Carregando…" : `${visible.length}${filter ? ` de ${data?.terms.length ?? 0}` : ""} termos${limit ? ` · limite ${limit.maximum}` : ""}`}</span>
        <button type="button" className="nt-import" onClick={() => fileInput.current?.click()} disabled={busy === "import"} title="CSV, XLSX, TXT ou PDF, um termo por linha na primeira coluna"><Upload size={13}/> {busy === "import" ? "Importando…" : "Importar lista"}</button>
        <input ref={fileInput} type="file" hidden accept=".csv,.xlsx,.xls,.txt,.pdf" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); }}/>
      </div>
      {notice && <div className={notice.ok ? "okmsg" : "err"} role="status">{notice.text}</div>}
      {error ? <ApiError message={error} onRetry={() => void load()}/> : <div className="nt-chips" aria-busy={loading}>
        {visible.map((item) => <span key={item.id} className={`ntc ${item.tipo} ${item.ativo ? "" : "off"}`} title={`${KINDS.find((entry) => entry.id === item.tipo)?.label}${item.ativo ? "" : " · pausado"}`}>
          <span className="tx">{item.termo}</span>
          <button type="button" aria-label={item.ativo ? `Pausar ${item.termo}` : `Retomar ${item.termo}`} title={item.ativo ? "Pausar" : "Retomar"} disabled={busy === item.id} onClick={() => void toggle(item)}>{item.ativo ? <Pause size={11} strokeWidth={2.2}/> : <Play size={11} strokeWidth={2.2}/>}</button>
          <button type="button" aria-label={`Excluir ${item.termo}`} title="Excluir" disabled={busy === item.id} onClick={() => void remove(item)}><X size={13} strokeWidth={2}/></button>
        </span>)}
        {!loading && !visible.length && <p className="nt-meta">{filter ? "Nenhum termo com esse filtro." : "Nenhum termo nesta categoria. Adicione o primeiro acima."}</p>}
      </div>}
      <footer className="nt-legend">{KINDS.map((item) => <span key={item.id} className={`ntl ${item.id}`}><i/>{item.label}: {item.hint.toLowerCase()}</span>)}<span className="ntl off"><i/>Pausado: não entra no cálculo</span></footer>
    </section>
  </section>;
}
