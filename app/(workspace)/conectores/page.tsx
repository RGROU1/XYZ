"use client";

import { useCallback, useEffect, useState } from "react";
import { Err, fmtD, fmtHM, fmtTs } from "@/lib/client/radar";

type Connector = { status: string; ultima_sincronizacao: string | null; total_coletado: number; ultima_mensagem: string | null } | null;
type Run = { id: string; origem: string; status: string; itens_recebidos: number | null; itens_novos: number | null; mensagem: string | null; iniciada_em: string; concluida_em: string | null };
type Check = { code: string; name: string; status: "conectado" | "desconectado" | "erro"; detail: string };
const pill = (status?: string) => status === "conectado" ? "ok" : status === "erro" ? "crit" : "warn";

export default function ConnectorsPage() {
  const [data, setData] = useState<{ connector: Connector; runs: Run[] } | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    setError("");
    const [a, b] = await Promise.allSettled([
      fetch("/api/connectors", { cache: "no-store" }).then(async (r) => { const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || `Falha HTTP ${r.status}`); return j; }),
      fetch("/api/health/connectors", { cache: "no-store" }).then(async (r) => { const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || `Falha HTTP ${r.status}`); return j.checks as Check[]; }),
    ]);
    if (a.status === "fulfilled") setData(a.value); else setError(a.reason instanceof Error ? a.reason.message : "Falha ao carregar.");
    if (b.status === "fulfilled") setChecks(b.value);
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function sync() {
    setBusy(true); setMsg(null);
    try { const r = await fetch("/api/ingestion/sync", { method: "POST" }); const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || `Falha HTTP ${r.status}`); setMsg({ ok: true, text: `Coleta concluída: ${j.received ?? 0} recebidos, ${j.saved ?? 0} gravados, ${j.pagesRead ?? 0} páginas lidas.` }); await load(); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "A coleta falhou." }); } finally { setBusy(false); }
  }
  const check = (code: string) => checks?.find((c) => c.code === code);
  const conn = data?.connector;
  const runs = data?.runs ?? [];
  const sb = check("supabase"); const ai = check("openai"); const pn = check("pncp");

  return <section className="page">
    <div className="head"><div><div className="eyebrow">Integrações</div><h1>Conectores</h1><p className="sub">Estado real de cada serviço usado pelo Radar.</p></div>
      <div className="head-actions"><button className="btn" type="button" onClick={() => void load()}>Atualizar estados</button><button className="btn primary" type="button" disabled={busy} onClick={() => void sync()}>{busy ? "Coletando…" : "Sincronizar agora"}</button></div></div>
    {msg && <div className={msg.ok ? "okmsg" : "err"} role="status">{msg.text}</div>}
    {error && <Err message={error} onRetry={() => void load()}/>}
    <div className="conn">
      <div className="card"><span className={`pill ${pill(conn?.status ?? pn?.status)}`}><i/>{conn?.status === "conectado" ? "Conectado" : conn?.status ?? pn?.status ?? "Verificando"}</span><h2>PNCP</h2><p>API pública de contratações com propostas abertas. {conn ? `${Number(conn.total_coletado).toLocaleString("pt-BR")} editais coletados${conn.ultima_sincronizacao ? `, última coleta em ${fmtTs(conn.ultima_sincronizacao)}` : ""}.` : pn?.detail ?? ""}</p></div>
      <div className="card"><span className={`pill ${pill(sb?.status)}`}><i/>{sb?.status === "conectado" ? "Ativo" : sb?.status ?? "Verificando"}</span><h2>Supabase</h2><p>{sb?.detail ?? "Banco de dados e armazenamento dos editais."}</p></div>
      <div className="card"><span className={`pill ${ai?.status === "conectado" ? "ok" : "warn"}`}><i/>{ai?.status === "conectado" ? "Ativo" : "A migrar"}</span><h2>Leitura de anexos (API do Claude)</h2><p>Lê o edital, gera o resumo e responde às perguntas com citação. O código atual ainda chama a OpenAI; a troca para a API do Claude faz parte da próxima entrega. {ai?.status === "conectado" ? "Chave OpenAI ativa." : "Sem chave OpenAI configurada."}</p></div>
      <div className="card"><span className="pill ok"><i/>Agendado</span><h2>Vercel</h2><p>Hospeda o Radar e roda a coleta automática às 7h e às 13h (Brasília). Precisa da variável CRON_SECRET no projeto da Vercel.</p></div>
    </div>
    <div className="card"><div className="card-h"><div><h2>Histórico de coletas</h2><small>Últimas {runs.length} execuções registradas no banco</small></div></div>
      {runs.length ? <div className="list">{runs.map((r) => <div key={r.id} className="trg" style={{ ["--cc" as string]: r.status === "concluida" ? "var(--ok)" : r.status === "erro" ? "var(--crit)" : "var(--warn)" } as React.CSSProperties}>
        <span className="stripe"/><div className="open" style={{ cursor: "default" }}><h3>{fmtD(r.iniciada_em)} às {fmtHM(r.iniciada_em)} · {r.origem}</h3><div className="meta"><span className={`st ${r.status === "concluida" ? "aprovada" : r.status === "erro" ? "descartada" : "analise"}`}>{r.status}</span><span>{r.itens_recebidos ?? 0} recebidos</span><span>{r.itens_novos ?? 0} novos</span>{r.mensagem && <span>{r.mensagem}</span>}</div></div><span/>
      </div>)}</div> : <div className="empty">{data ? "Nenhuma coleta registrada ainda." : "Carregando…"}</div>}
    </div>
  </section>;
}
