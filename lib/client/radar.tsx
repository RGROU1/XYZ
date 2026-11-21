"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { SEGMENTS } from "@/lib/shared/constants";

export type Row = {
  id: string; numero_edital: string; orgao: string; uf: string; municipio: string | null; objeto: string;
  segmento_principal_id: string | null; aderencia_percentual: number; data_encerramento: string; status_triagem: string;
  valor_estimado: number | null; termos_encontrados: string[]; motivo_descarte: string | null; triagem_atualizada_em: string | null; modalidade: string | null;
};
export type Dashboard = {
  collected: number; rows: Row[]; ufCounts: Record<string, number>; daily: Record<string, number>;
  connector: { status: string; ultima_sincronizacao: string | null; total_coletado: number } | null;
};

type Ctx = { data: Dashboard | null; error: string; loading: boolean; reload: (silent?: boolean) => Promise<void>; patchRow: (id: string, patch: Partial<Row>) => void };
const RadarContext = createContext<Ctx>({ data: null, error: "", loading: true, reload: async () => {}, patchRow: () => {} });

/** Carrega uma vez os dados compartilhados (barra lateral, Visão geral, Triagem, filtros). */
export function RadarProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async (silent = false) => {
    if (!silent) { setLoading(true); setError(""); }
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`);
      setData(body as Dashboard);
    } catch (cause) { if (!silent) setError(cause instanceof Error ? cause.message : "Erro ao consultar o banco."); }
    finally { if (!silent) setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  // Mantém o painel em dia com o banco: ao voltar para a aba e a cada minuto com a aba aberta.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") void reload(true); };
    const timer = setInterval(tick, 60000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [reload]);
  const patchRow = useCallback((id: string, patch: Partial<Row>) => setData((current) => current && { ...current, rows: current.rows.map((row) => row.id === id ? { ...row, ...patch } : row) }), []);
  return <RadarContext.Provider value={{ data, error, loading, reload, patchRow }}>{children}</RadarContext.Provider>;
}
export const useRadar = () => useContext(RadarContext);

/* ---------- formatação e regras compartilhadas ---------- */
export const PRIO = 80;
export const CATS = SEGMENTS.map((item) => ({ id: item.id, nome: item.name, marca: item.brand }));
export const catOf = (id: string | null | undefined) => CATS.find((item) => item.id === id);
export const cv = (id: string | null | undefined) => (id ? { "--cc": `var(--c-${id})` } : {}) as React.CSSProperties;

export const ST: Record<string, { one: string; many: string; desc: string; cls: string }> = {
  nova: { one: "Nova", many: "Novas", desc: "Ainda não avaliadas pela equipe", cls: "nova" },
  em_analise: { one: "Em análise", many: "Em análise", desc: "Alguém está avaliando o edital", cls: "analise" },
  aprovada: { one: "Aprovada", many: "Aprovadas", desc: "A SisnacMed vai participar", cls: "aprovada" },
  descartada: { one: "Descartada", many: "Descartadas", desc: "Fora do interesse; podem ser restauradas", cls: "descartada" },
};
export const ST_KEYS = ["nova", "em_analise", "aprovada", "descartada"] as const;
export const REASONS = ["Fora do portfólio", "Prazo curto", "Valor baixo", "Exigência técnica", "Outro"];

const BR = "America/Sao_Paulo";
export const isoBR = (value: string | number | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: BR, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
export const todayISO = () => isoBR(Date.now());
/** Dias corridos até a data de encerramento, no calendário de Brasília. */
export const days = (value: string | null | undefined) => {
  if (!value || Number.isNaN(Date.parse(value))) return null;
  const a = Date.parse(`${isoBR(value)}T12:00:00Z`), b = Date.parse(`${todayISO()}T12:00:00Z`);
  return Math.round((a - b) / 86400000);
};
export const fmtD = (value: string | null | undefined) => { if (!value || Number.isNaN(Date.parse(value))) return "—"; return isoBR(value).split("-").reverse().join("/"); };
export const fmtHM = (value: string | null | undefined) => { if (!value || Number.isNaN(Date.parse(value))) return ""; return new Intl.DateTimeFormat("pt-BR", { timeZone: BR, hour: "2-digit", minute: "2-digit" }).format(new Date(value)); };
export const fmtTs = (value: string | null | undefined) => value ? `${fmtD(value).slice(0, 5)} às ${fmtHM(value)}` : "";
export const due = (value: string | null | undefined) => { const d = days(value); return d == null ? "—" : d <= 0 ? "hoje" : `D+${d}`; };
export const brl = (value: number | null | undefined) => value == null || value <= 1 ? "Valor não informado" : Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
export const norm = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const modN = (value: string | null | undefined) => value ? value.replace("Pregão - Eletrônico", "Pregão Eletrônico") : "Modalidade não informada";

export async function setTriage(id: string, status: string, motivo = "") {
  const response = await fetch(`/api/opportunities/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status, motivo }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.error) throw new Error(body.error || `Falha HTTP ${response.status}`);
  return body.data as { status_triagem: string; motivo_descarte: string | null; triagem_atualizada_em: string | null };
}

/** Estados com posição no mapa em grade (linha, coluna) e região. */
export const UFS: Record<string, [string, string, number, number]> = {
  AC: ["Acre", "Norte", 2, 0], AM: ["Amazonas", "Norte", 1, 1], RR: ["Roraima", "Norte", 0, 1], AP: ["Amapá", "Norte", 0, 3], PA: ["Pará", "Norte", 1, 2], RO: ["Rondônia", "Norte", 2, 1], TO: ["Tocantins", "Norte", 2, 2],
  MA: ["Maranhão", "Nordeste", 1, 3], CE: ["Ceará", "Nordeste", 1, 4], RN: ["Rio Grande do Norte", "Nordeste", 1, 5], PI: ["Piauí", "Nordeste", 2, 3], PE: ["Pernambuco", "Nordeste", 2, 4], PB: ["Paraíba", "Nordeste", 2, 5], BA: ["Bahia", "Nordeste", 3, 3], SE: ["Sergipe", "Nordeste", 3, 4], AL: ["Alagoas", "Nordeste", 3, 5],
  MT: ["Mato Grosso", "Centro-Oeste", 3, 1], GO: ["Goiás", "Centro-Oeste", 3, 2], DF: ["Distrito Federal", "Centro-Oeste", 4, 2], MS: ["Mato Grosso do Sul", "Centro-Oeste", 4, 1],
  MG: ["Minas Gerais", "Sudeste", 4, 3], ES: ["Espírito Santo", "Sudeste", 4, 4], SP: ["São Paulo", "Sudeste", 5, 2], RJ: ["Rio de Janeiro", "Sudeste", 5, 3],
  PR: ["Paraná", "Sul", 6, 2], SC: ["Santa Catarina", "Sul", 7, 2], RS: ["Rio Grande do Sul", "Sul", 7, 1],
};
export const REGS = ["Norte", "Nordeste", "Centro-Oeste", "Sudeste", "Sul"];

export function Err({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className="err" role="alert"><b>Não foi possível carregar os dados.</b><span>{message}</span>{onRetry && <button className="btn small" type="button" style={{ justifySelf: "start" }} onClick={onRetry}>Tentar novamente</button>}</div>;
}
