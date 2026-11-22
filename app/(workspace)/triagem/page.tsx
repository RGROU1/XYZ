"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Err, ST, ST_KEYS, catOf, cv, days, fmtTs, norm, setTriage, useRadar } from "@/lib/client/radar";

const EMPTY: Record<string, string> = { nova: "Nada novo para avaliar.", em_analise: "Arraste para cá o que alguém está avaliando.", aprovada: "Arraste para cá o que a SisnacMed vai disputar.", descartada: "Nada descartado." };

export default function TriagePage() {
  const router = useRouter();
  const { data, error, loading, reload, patchRow } = useRadar();
  const [q, setQ] = useState("");
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function move(id: string, status: string, motivo = "") {
    if (status === "descartada" && !motivo) { setAsking(id); return; }
    setAsking(null); setMsg(null);
    const before = data?.rows.find((row) => row.id === id);
    patchRow(id, { status_triagem: status, motivo_descarte: status === "descartada" ? motivo : null, triagem_atualizada_em: new Date().toISOString() });
    try { const saved = await setTriage(id, status, motivo); patchRow(id, saved); setMsg({ ok: true, text: `Movido para ${ST[status].many}. Salvo no banco.` }); }
    catch (cause) { if (before) patchRow(id, before); setMsg({ ok: false, text: cause instanceof Error ? cause.message : "Não foi possível salvar o status." }); }
  }

  const nq = norm(q.trim());
  const all = (data?.rows ?? []).filter((row) => !nq || norm(`${row.objeto} ${row.orgao} ${row.numero_edital} ${row.municipio ?? ""}`).includes(nq));

  return <section className="page">
    <div className="head"><div><div className="eyebrow">Acompanhamento</div><h1>Triagem</h1><p className="sub">Cada coluna é um status. Arraste um edital entre colunas ou use &quot;Mover para&quot;. Descartados ficam guardados e podem voltar a qualquer momento.</p></div>
      <input className="input" type="search" placeholder="Buscar em todas as colunas" aria-label="Buscar na triagem" style={{ maxWidth: 340 }} value={q} onChange={(e) => setQ(e.target.value)}/></div>
    {msg && <div className={msg.ok ? "okmsg" : "err"} role="status">{msg.text}</div>}
    {error ? <Err message={error} onRetry={() => void reload()}/> : !data ? <div className="card loading">{loading ? "Carregando…" : "Sem dados."}</div> :
    <div className="board" onDragEnd={() => { setDrag(null); setOver(null); }}>
      {ST_KEYS.map((s) => {
        const l = all.filter((row) => (ST[row.status_triagem] ? row.status_triagem : "nova") === s).sort((a, b) => s === "nova" ? a.data_encerramento.localeCompare(b.data_encerramento) : (b.triagem_atualizada_em ?? "").localeCompare(a.triagem_atualizada_em ?? ""));
        return <section key={s} className={`kcol ${ST[s].cls} ${over === s ? "over" : ""}`} aria-label={ST[s].many}
          onDragOver={(e) => { if (!drag) return; e.preventDefault(); setOver(s); }}
          onDrop={(e) => { e.preventDefault(); const id = drag; setDrag(null); setOver(null); const row = data.rows.find((r) => r.id === id); if (id && row && row.status_triagem !== s) void move(id, s); }}>
          <div className="kh"><div><b>{ST[s].many}</b><em>{l.length}</em></div><small>{ST[s].desc}</small></div>
          <div className="kl">{l.length ? l.map((row) => { const c = catOf(row.segmento_principal_id); const d = days(row.data_encerramento);
            return <article key={row.id} className={`kc ${drag === row.id ? "drag" : ""}`} draggable onDragStart={(e) => { setDrag(row.id); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", row.id); } catch { /* navegador sem suporte */ } }} style={cv(row.segmento_principal_id)}>
              <button className="open" type="button" onClick={() => router.push(`/oportunidades/${row.id}`)}>{row.objeto}</button>
              <div className="m">{c ? <span className="tag" style={cv(c.id)}>{c.nome}</span> : <span className="tag none">Sem categoria</span>}<span>{row.municipio}/{row.uf}</span><span className={d != null && d <= 3 ? "hot" : ""}>{d == null ? "" : d <= 0 ? "encerra hoje" : `D+${d}`}</span><span>{row.aderencia_percentual}%</span></div>
              {row.triagem_atualizada_em && s !== "nova" && <div className="w">{ST[s].one} em {fmtTs(row.triagem_atualizada_em)}{row.motivo_descarte ? ` · ${row.motivo_descarte}` : ""}</div>}
              {asking === row.id ? <div className="reasons"><span>Motivo do descarte:</span>{["Fora do portfólio", "Prazo curto", "Valor baixo", "Exigência técnica", "Outro"].map((r) => <button key={r} className="chip" type="button" onClick={() => void move(row.id, "descartada", r)}>{r}</button>)}<button className="btn small" type="button" onClick={() => setAsking(null)}>Cancelar</button></div>
                : <select aria-label="Mover para" value="" onChange={(e) => { if (e.target.value) void move(row.id, e.target.value); }}><option value="">Mover para…</option>{ST_KEYS.filter((k) => k !== s).map((k) => <option key={k} value={k}>{k === "nova" && s === "descartada" ? "Restaurar (Novas)" : ST[k].many}</option>)}</select>}
            </article>; }) : <div className="kempty">{EMPTY[s]}</div>}</div>
        </section>; })}
    </div>}
    {data && <p className="proto" style={{ margin: 0 }}>A Triagem mostra os {data.rows.length} editais com alguma aderência. Cada mudança fica salva no Supabase.</p>}
  </section>;
}
