"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { CATS, RadarProvider, cv, fmtTs, useRadar } from "@/lib/client/radar";

const I = {
  visao: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 13h4v7H4zM10 8h4v12h-4zM16 4h4v16h-4z"/></svg>,
  opp: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M5 4h10l4 4v12H5z"/><path d="M9 12h6M9 16h6"/></svg>,
  tri: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 6h16M4 12h10M4 18h6"/><path d="m15 17 2 2 4-4"/></svg>,
  termos: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg>,
  conn: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M8 7V3M16 7V3M6 7h12v5a6 6 0 0 1-12 0zM12 18v3"/></svg>,
  set: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01"/></svg>,
};
const LINKS = [
  { href: "/", label: "Visão geral", icon: I.visao },
  { href: "/oportunidades", label: "Oportunidades", icon: I.opp },
  { href: "/triagem", label: "Triagem", icon: I.tri, badge: true },
  { href: "/inteligencia", label: "Mapa de termos", icon: I.termos },
  { href: "/conectores", label: "Conectores", icon: I.conn },
  { href: "/settings", label: "Settings", icon: I.set },
];

function SideCats() {
  const { data } = useRadar();
  const pathname = usePathname();
  const params = useSearchParams();
  const selected = (params.get("segments") || "").split(",").filter(Boolean);
  const one = pathname === "/oportunidades" && selected.length === 1 ? selected[0] : null;
  const count = (id: string) => data ? data.rows.filter((row) => row.segmento_principal_id === id).length : null;
  return <div className="side-cats" aria-label="Filtrar oportunidades por categoria">
    <div className="cap"><span>Categorias</span>{one && <Link href="/oportunidades">limpar filtro</Link>}</div>
    {CATS.map((cat) => <Link key={cat.id} href={one === cat.id ? "/oportunidades" : `/oportunidades?segments=${cat.id}&minScore=1`} aria-current={one === cat.id} style={cv(cat.id)} title={`Ver oportunidades de ${cat.nome}`}><span className="dot"/>{cat.nome}<em>{count(cat.id) ?? "·"}</em></Link>)}
  </div>;
}

function Frame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { data, error } = useRadar();
  const [theme, setTheme] = useState<string | null>(null);
  useEffect(() => { setTheme(document.documentElement.dataset.theme ?? null); }, []);
  function toggleTheme() {
    const dark = theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next; setTheme(next);
    try { localStorage.setItem("radar-theme", next); } catch { /* sem armazenamento local */ }
  }
  const active = (href: string) => href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
  const current = LINKS.find((link) => active(link.href))?.label ?? "Radar";
  const crumb = pathname.startsWith("/oportunidades/") ? "Edital" : current;
  const analise = data?.rows.filter((row) => row.status_triagem === "em_analise").length ?? 0;
  const conn = data?.connector;
  const pill = error ? <span className="pill crit"><i/><span className="lbl">Banco indisponível</span></span>
    : conn?.status === "conectado" ? <span className="pill ok"><i/><span className="lbl">PNCP conectado</span></span>
    : <span className="pill warn"><i/><span className="lbl">{conn ? `PNCP ${conn.status}` : "Verificando PNCP"}</span></span>;
  return <div className="app">
    <aside className="side">
      <Link href="/" className="lockup" style={{ textDecoration: "none" }} aria-label="SisnacMed Radar de licitações">
        <img className="logo" src="/sisnacmed-logo-negativo.png" alt="SisnacMed Soluções em Saúde" width={180} height={37}/>
        <span className="lock-sub">Radar de licitações</span>
      </Link>
      <nav className="nav" aria-label="Seções">
        {LINKS.map((link) => <Link key={link.href} href={link.href} aria-current={active(link.href) ? "page" : undefined}>{link.icon}<span>{link.label}</span>{link.badge && analise > 0 && <b className="nb" title={`${analise} em análise`}>{analise}</b>}</Link>)}
      </nav>
      <Suspense fallback={null}><SideCats/></Suspense>
      <div className="side-foot"><b>{data ? `${data.collected.toLocaleString("pt-BR")} editais na base` : "Radar de licitações"}</b><br/>Dados do PNCP gravados no Supabase</div>
    </aside>
    <main>
      <header className="top">
        <div className="crumb">SisnacMed / <b>{crumb}</b></div>
        <div className="sync">
          {pill}
          <span className="lbl">{conn?.ultima_sincronizacao ? `Última coleta ${fmtTs(conn.ultima_sincronizacao)}` : ""}</span>
          <button className="theme-btn" type="button" onClick={toggleTheme} title="Alternar tema claro/escuro" aria-label="Alternar tema"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z"/></svg></button>
        </div>
      </header>
      {children}
      <footer className="foot"><span>&copy; 2026 Rafael Grou. Todos os direitos reservados.</span><span className="pb">Powered by
        <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.2 2.5 4 14h7.2l-.6 7.5L20 10h-7.3z" fill="currentColor"/></svg>Supabase</span>
        <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 22 20.5H2z" fill="currentColor"/></svg>Vercel</span>
        <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/></svg>Claude</span></span></footer>
    </main>
  </div>;
}

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return <RadarProvider><Frame>{children}</Frame></RadarProvider>;
}
