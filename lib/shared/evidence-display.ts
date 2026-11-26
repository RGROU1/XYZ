/**
 * Prepara as evidências de uma licitação para exibição.
 *
 * Os trechos gravados pela coleta saem do texto bruto das páginas e costumam trazer o cabeçalho
 * do órgão (endereço, telefone, "Página N de M"), repetido em todas as páginas. Este módulo tira
 * o cabeçalho, recorta o trecho em volta do termo encontrado e descarta evidências repetidas.
 */

export type RawEvidence = Record<string, unknown>;
export type DisplayEvidence = { label: string; text: string; page: number | null; jump: string };

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const PAGE_LINE = /^(p[aá]gina|pag\.?|fls?\.?)\s*\d+(\s*(de|\/)\s*\d+)?$/i;

/** Linhas do topo das páginas que se repetem em páginas diferentes (cabeçalho do órgão). */
function repeatedLines(items: RawEvidence[]) {
  const pages = new Map<string, Set<number>>();
  for (const e of items) {
    const page = Number(e.pagina);
    if (!page) continue;
    for (const line of String(e.trecho ?? "").split(/\r?\n/).map(fold).filter(Boolean).slice(0, 6)) {
      const set = pages.get(line) ?? new Set<number>();
      set.add(page);
      pages.set(line, set);
    }
  }
  return new Set(Array.from(pages.entries()).filter(([line, set]) => set.size >= 2 && line.length >= 4).map(([line]) => line));
}

/** Recorta cerca de `size` caracteres em volta da primeira ocorrência do termo, cortando em palavras. */
export function windowAround(text: string, term: string, size = 260) {
  if (text.length <= size) return text;
  const at = term ? fold(text).indexOf(fold(term)) : -1;
  let start = at < 0 ? 0 : Math.max(0, at - Math.floor(size / 3));
  let end = Math.min(text.length, start + size);
  if (end === text.length) start = Math.max(0, end - size);
  if (start > 0) { const space = text.indexOf(" ", start); if (space > 0 && space - start < 30) start = space + 1; }
  if (end < text.length) { const space = text.lastIndexOf(" ", end); if (space > start + size / 2) end = space; }
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

export function cleanEvidence(items: RawEvidence[], max = 4): DisplayEvidence[] {
  const raw = items.map((e) => String(e.trecho ?? ""));
  const repeated = repeatedLines(items);
  const out: DisplayEvidence[] = [];
  const seen: string[] = [];
  items.forEach((e, i) => {
    const term = String(e.termo ?? "");
    const lines = raw[i].split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l && !PAGE_LINE.test(l) && !repeated.has(fold(l)));
    const body = lines.join(" ").replace(/\s+/g, " ").trim();
    if (body.length < 12) return;
    const semantic = /leitura sem/i.test(term);
    const at = semantic || !term ? 0 : fold(body).indexOf(fold(term));
    // Trecho que não mostra o termo não comprova nada: fica de fora.
    if (at < 0) return;
    const text = windowAround(body, semantic ? "" : term);
    // Evidência repetida: o mesmo texto a partir do termo já apareceu em outra evidência.
    const plain = fold(body).replace(/[^a-z0-9]+/g, " ");
    const from = semantic || !term ? 0 : Math.max(0, plain.indexOf(fold(term).replace(/[^a-z0-9]+/g, " ")));
    const key = plain.slice(from, from + 70).trim();
    if (seen.includes(key)) return;
    seen.push(key);
    const page = Number(e.pagina) || null;
    const source = String(e.fonte ?? "");
    const label = [semantic ? "Leitura do Claude" : term || "Termo", source && !/^objeto/i.test(source) ? source : source ? "objeto no PNCP" : "", page ? `página ${page}` : ""].filter(Boolean).join(" · ");
    out.push({ label, text, page, jump: text.replace(/…/g, "").slice(0, 120) });
  });
  return out.slice(0, max);
}
