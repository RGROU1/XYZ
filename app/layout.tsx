import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Radar de Licitações · SisnacMed",
  description: "Inteligência comercial para editais públicos da SisnacMed.",
  applicationName: "Radar SisnacMed",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
