export const SEGMENTS = [
  { id: "insumos", name: "Insumos", brand: "Materiais médico-hospitalares", color: "#2F5D9E" },
  { id: "unitarizadora", name: "Unitarizadora", brand: "Farmácia e logística hospitalar", color: "#A17FE0" },
  { id: "dispensarios", name: "Dispensários Eletrônicos", brand: "Farmácia e logística hospitalar", color: "#D9762B" },
  { id: "enfermagem", name: "Enfermagem", brand: "Easy Vein · Easy Crusher", color: "#C2456A" },
  { id: "cozinha", name: "Cozinha Hospitalar", brand: "Nutrição e dietética · Burlodge", color: "#A0850F" },
  { id: "infusoes", name: "Infusões", brand: "Kapsam", color: "#2E9BD6" },
  { id: "rss", name: "RSS Ambiental", brand: "Tratamento de resíduos · Celitron", color: "#0E8F6A" },
] as const;

export const REGIONS: Record<string, string> = {
  AC: "Norte", AP: "Norte", AM: "Norte", PA: "Norte", RO: "Norte", RR: "Norte", TO: "Norte",
  AL: "Nordeste", BA: "Nordeste", CE: "Nordeste", MA: "Nordeste", PB: "Nordeste", PE: "Nordeste", PI: "Nordeste", RN: "Nordeste", SE: "Nordeste",
  DF: "Centro-Oeste", GO: "Centro-Oeste", MS: "Centro-Oeste", MT: "Centro-Oeste",
  ES: "Sudeste", MG: "Sudeste", RJ: "Sudeste", SP: "Sudeste",
  PR: "Sul", RS: "Sul", SC: "Sul",
};

export const TRIAGE_STATUSES = [
  { id: "nova", label: "Nova" },
  { id: "em_analise", label: "Em análise" },
  { id: "aprovada", label: "Aprovada" },
  { id: "descartada", label: "Descartada" },
] as const;

export type SegmentId = (typeof SEGMENTS)[number]["id"];
export type TriageStatus = (typeof TRIAGE_STATUSES)[number]["id"];
