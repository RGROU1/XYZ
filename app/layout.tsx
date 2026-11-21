import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Radar SisnacMed",
  description: "Radar de licitações da SisnacMed: coleta no PNCP, aderência por segmento e leitura do edital.",
  applicationName: "Radar SisnacMed",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR">
    <head>
      <link rel="preconnect" href="https://fonts.googleapis.com"/>
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin=""/>
      {/* eslint-disable-next-line @next/next/no-page-custom-font */}
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500&display=swap"/>
      <script dangerouslySetInnerHTML={{ __html: "try{var t=localStorage.getItem('radar-theme');if(t)document.documentElement.dataset.theme=t}catch(e){}" }}/>
    </head>
    <body>{children}</body>
  </html>;
}
