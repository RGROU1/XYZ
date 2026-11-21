"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Activity, Bell, BriefcaseBusiness, FileSearch, Layers3 } from "lucide-react";


const links = [
  { href: "/", label: "Visão geral", icon: Activity },
  { href: "/oportunidades", label: "Oportunidades", icon: BriefcaseBusiness },
  { href: "/inteligencia", label: "Mapa de termos", icon: FileSearch },
  { href: "/conectores", label: "Conectores", icon: Layers3 },
];

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [localSetup, setLocalSetup] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/configuration", { cache: "no-store" })
      .then(response => response.json())
      .then(config => {
        if (!alive) return;
        setLocalSetup(config.localSetup === true);
        if (config.localSetup && !config.configured) {
          router.replace("/configuracao");
          return;
        }
        setReady(true);
      })
      .catch(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [router]);

  if (!ready) return <div className="loading">Preparando Radar…</div>;

  const current = links.find((link) => link.href === pathname)?.label ?? (pathname.startsWith("/oportunidades/") ? "Detalhes do edital" : "Radar");
  return <div className="app-frame">
    <aside className="sidebar">
      <Link href="/" className="brand-lockup" aria-label="SisnacMed Radar">
        <div className="brand-logo"><img src="/sisnacmed-logo-negativo.png" alt="SisnacMed Soluções em Saúde" width={180} height={37}/><div className="brand-sub">Radar de licitações</div></div>
      </Link>
      <div className="nav-caption">Inteligência comercial</div>
      <nav className="nav-list">
        {links.map(({ href, label, icon: Icon }) => <Link className={`nav-item ${(href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`)) ? "active" : ""}`} href={href} key={href}><Icon size={16} strokeWidth={1.8}/><span>{label}</span></Link>)}
      </nav>
      {localSetup && <Link href="/configuracao" className="nav-item">Configuração do banco</Link>}
      <div className="sidebar-spacer" />
      <div className="sidebar-card"><div className="eyebrow">RADAR ATIVO</div><p>A análise prioriza aderência aos segmentos SisnacMed. A decisão final permanece com a equipe.</p></div>
      <div className="sidebar-foot"><div className="avatar">S</div><div><div className="member-name">Equipe SisnacMed</div><div className="member-role">Radar de licitações</div></div></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="crumbs">SisnacMed <span style={{ color: "#c1ccca", padding: "0 7px" }}>/</span><strong>{current}</strong></div><div className="top-actions"><span className="status-chip"><span className="status-dot"/> Acesso direto</span><button className="icon-button" title="Notificações"><Bell size={15}/></button></div></header>
      {children}
    </main>
  </div>;
}
