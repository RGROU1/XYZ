"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, BriefcaseBusiness, FileSearch, Layers3 } from "lucide-react";

const links = [
  { href: "/", label: "Visão geral", icon: Activity },
  { href: "/oportunidades", label: "Oportunidades", icon: BriefcaseBusiness },
  { href: "/inteligencia", label: "Mapa de termos", icon: FileSearch },
  { href: "/conectores", label: "Conectores", icon: Layers3 },
];

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const current = links.find((link) => link.href === pathname)?.label ?? (pathname.startsWith("/oportunidades/") ? "Detalhe do edital" : "Radar");
  return <div className="app-frame">
    <aside className="sidebar">
      <Link href="/" className="brand-lockup" aria-label="SisnacMed Radar de licitações">
        <div className="brand-logo"><img src="/sisnacmed-logo-negativo.png" alt="SisnacMed Soluções em Saúde" width={180} height={37}/><div className="brand-sub">Radar de licitações</div></div>
      </Link>
      <nav className="nav-list" aria-label="Seções">
        {links.map(({ href, label, icon: Icon }) => <Link className={`nav-item ${(href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`)) ? "active" : ""}`} href={href} key={href}><Icon size={16} strokeWidth={1.8}/><span>{label}</span></Link>)}
      </nav>
      <div className="sidebar-spacer" />
      <div className="sidebar-card"><div className="eyebrow">Como ler</div><p>A aderência mede quanto o edital combina com o vocabulário de cada segmento. A decisão final é da equipe.</p></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="crumbs">SisnacMed <span className="crumb-sep">/</span><strong>{current}</strong></div></header>
      {children}
      <footer className="app-footer"><span>© 2026 Rafael Grou. Todos os direitos reservados.</span><span>Powered by Supabase · Vercel · Claude</span></footer>
    </main>
  </div>;
}
