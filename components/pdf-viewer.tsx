"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Download, Minus, Plus } from "lucide-react";

type Line = { page: number; str: string; norm: string; x: number; y: number; w: number; h: number };
type Box = { x: number; y: number; w: number; h: number };
type Mark = Box & { page: number; kind: "term" | "evidence" | "flash" | "search"; label?: string; key: string };
type PageInfo = { n: number; ratio: number };

export type SearchHit = { page: number; snippet: string; text: string };
export type PdfViewerHandle = {
  jumpTo: (target: { page?: number | null; text?: string | null }) => void;
  /** Procura o termo no texto do PDF aberto. Retorna null enquanto o documento não está pronto. */
  search: (term: string) => SearchHit[] | null;
};
type Props = { src: string; downloadHref: string; title: string; terms: string[]; evidence: string[]; onReady?: (count: (term: string) => number) => void };

const normalize = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[-–]/g, " ");
const ZOOMS = [0.6, 0.8, 1, 1.25, 1.5, 2];

/**
 * Mostra o arquivo original do edital, página por página, com as marcações por cima.
 * O PDF não é convertido: cada página é desenhada pelo PDF.js a partir do arquivo do PNCP.
 */
export const PdfViewer = forwardRef<PdfViewerHandle, Props>(function PdfViewer({ src, downloadHref, title, terms, evidence, onReady }, ref) {
  const scroller = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const canvasRefs = useRef(new Map<number, HTMLCanvasElement>());
  const docRef = useRef<any>(null);
  const renderTasks = useRef(new Map<number, any>());
  const renderedWidth = useRef(new Map<number, number>());
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "not-pdf" | "error">("loading");
  const [message, setMessage] = useState("");
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);

  useEffect(() => {
    let cancelled = false;
    setState("loading"); setPages([]); setLines([]); setMarks([]); renderedWidth.current.clear();
    (async () => {
      try {
        const response = await fetch(src, { cache: "force-cache" });
        if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || `Falha HTTP ${response.status}`); }
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (cancelled) return;
        if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) { setState("not-pdf"); return; }
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const pdf = await pdfjs.getDocument({ data: bytes }).promise;
        if (cancelled) { void pdf.destroy(); return; }
        docRef.current = pdf;
        const info: PageInfo[] = []; const collected: Line[] = [];
        for (let n = 1; n <= pdf.numPages; n += 1) {
          const page = await pdf.getPage(n);
          const viewport = page.getViewport({ scale: 1 });
          info.push({ n, ratio: viewport.width / viewport.height });
          const content = await page.getTextContent();
          for (const item of content.items as Array<any>) {
            if (typeof item.str !== "string" || !item.str.trim()) continue;
            const t = item.transform as number[];
            const height = Math.hypot(t[2], t[3]) || item.height || 10;
            collected.push({ page: n, str: item.str, norm: normalize(item.str), x: (t[4] / viewport.width) * 100, y: ((viewport.height - t[5] - height * 0.82) / viewport.height) * 100, w: (item.width / viewport.width) * 100, h: ((height * 1.12) / viewport.height) * 100 });
          }
          if (cancelled) return;
        }
        setPages(info); setLines(collected); setState("ready");
      } catch (error) {
        if (!cancelled) { setState("error"); setMessage(error instanceof Error ? error.message : "Não foi possível abrir o arquivo."); }
      }
    })();
    return () => { cancelled = true; renderTasks.current.forEach((task) => task?.cancel?.()); void docRef.current?.destroy?.(); docRef.current = null; };
  }, [src]);

  const drawPage = useCallback(async (n: number) => {
    const pdf = docRef.current; const holder = pageRefs.current.get(n); const canvas = canvasRefs.current.get(n);
    if (!pdf || !holder || !canvas || !holder.clientWidth) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(holder.clientWidth * ratio);
    if (renderedWidth.current.get(n) === width) return;
    renderedWidth.current.set(n, width);
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    renderTasks.current.get(n)?.cancel?.();
    canvas.width = viewport.width; canvas.height = viewport.height;
    const task = page.render({ canvasContext: canvas.getContext("2d")!, viewport });
    renderTasks.current.set(n, task);
    task.promise.catch(() => undefined);
  }, []);

  useEffect(() => {
    if (state !== "ready") return;
    const redraw = () => pages.forEach((page) => void drawPage(page.n));
    redraw();
    const observer = new ResizeObserver(() => { window.clearTimeout((observer as any).timer); (observer as any).timer = window.setTimeout(redraw, 120); });
    if (scroller.current) observer.observe(scroller.current);
    return () => observer.disconnect();
  }, [state, pages, zoom, drawPage]);

  const linesFor = useCallback((text: string) => {
    const key = normalize(text).replace(/\s+/g, " ").trim().slice(0, 40);
    if (key.length < 8) return null;
    const start = lines.findIndex((line) => normalize(line.str).replace(/\s+/g, " ").includes(key.slice(0, Math.min(key.length, 28))));
    if (start < 0) return null;
    const out = [lines[start]];
    let remaining = normalize(text).length - lines[start].norm.length;
    for (let k = start + 1; k < lines.length && remaining > 0 && lines[k].page === lines[start].page; k += 1) { out.push(lines[k]); remaining -= lines[k].norm.length; }
    return out;
  }, [lines]);

  const readyRef = useRef(onReady); readyRef.current = onReady;
  useEffect(() => {
    if (state !== "ready") return;
    readyRef.current?.((term) => { const needle = normalize(term).replace(/\s+/g, " ").trim(); if (!needle) return 0; let total = 0; lines.forEach((line) => { const text = line.norm.replace(/\s+/g, " "); let at = text.indexOf(needle); while (at >= 0) { total += 1; at = text.indexOf(needle, at + needle.length); } }); return total; });
  }, [state, lines]);

  useEffect(() => {
    if (state !== "ready") return;
    const next: Mark[] = [];
    terms.filter(Boolean).forEach((term) => {
      const needle = normalize(term);
      lines.forEach((line, index) => {
        let at = line.norm.indexOf(needle);
        while (at >= 0) {
          const size = line.norm.length || 1;
          next.push({ kind: "term", label: term, page: line.page, key: `t${index}-${at}-${term}`, x: line.x + (line.w * at) / size - 0.4, y: line.y - 0.2, w: (line.w * needle.length) / size + 0.8, h: line.h + 0.4 });
          at = line.norm.indexOf(needle, at + needle.length);
        }
      });
    });
    evidence.filter(Boolean).slice(0, 5).forEach((text, index) => {
      const found = linesFor(text);
      if (found) next.push({ kind: "evidence", page: found[0].page, key: `e${index}`, ...boxOf(found) });
    });
    setMarks(next);
  }, [state, lines, terms, evidence, linesFor]);

  useImperativeHandle(ref, () => ({
    jumpTo({ page, text }) {
      const holderScroller = scroller.current; if (!holderScroller) return;
      holderScroller.scrollIntoView({ behavior: "smooth", block: "start" });
      const found = text ? linesFor(text) : null;
      const targetPage = found?.[0].page ?? page ?? null;
      if (!targetPage) return;
      const holder = pageRefs.current.get(targetPage); if (!holder) return;
      const box = found ? boxOf(found) : null;
      holderScroller.scrollTo({ top: holder.offsetTop + (box ? (box.y / 100) * holder.clientHeight : 0) - 40, behavior: "smooth" });
      if (box) {
        const key = `f${Date.now()}`;
        setMarks((current) => [...current, { kind: "flash", page: targetPage, key, ...box }]);
        window.setTimeout(() => setMarks((current) => current.filter((mark) => mark.key !== key)), 2200);
      }
    },
    search(term) {
      const needle = normalize(term).replace(/\s+/g, " ").trim();
      if (state !== "ready") return null;
      setMarks((current) => current.filter((mark) => mark.kind !== "search"));
      if (needle.length < 2) return [];
      const hits: SearchHit[] = []; const found: Mark[] = [];
      lines.forEach((line, index) => {
        const norm = line.norm.replace(/\s+/g, " ");
        let at = norm.indexOf(needle);
        while (at >= 0 && hits.length < 200) {
          const size = norm.length || 1;
          found.push({ kind: "search", label: term, page: line.page, key: `s${index}-${at}`, x: line.x + (line.w * at) / size - 0.4, y: line.y - 0.2, w: (line.w * needle.length) / size + 0.8, h: line.h + 0.4 });
          const around = [lines[index - 1], line, lines[index + 1]].filter((item) => item && item.page === line.page).map((item) => item!.str.trim()).join(" ");
          hits.push({ page: line.page, snippet: around.length > 220 ? `${around.slice(0, 217)}…` : around, text: line.str });
          at = norm.indexOf(needle, at + needle.length);
        }
      });
      setMarks((current) => [...current.filter((mark) => mark.kind !== "search"), ...found]);
      return hits;
    },
  }), [linesFor, lines, state]);

  const onScroll = () => {
    const holderScroller = scroller.current; if (!holderScroller) return;
    const middle = holderScroller.scrollTop + holderScroller.clientHeight / 3;
    let visible = 1; pageRefs.current.forEach((holder, n) => { if (holder.offsetTop <= middle) visible = Math.max(visible, n); });
    setCurrent(visible);
  };
  const termCount = marks.filter((mark) => mark.kind === "term").length;

  return <section className="card pdf-card" aria-label="Documento do edital">
    <div className="pdf-bar">
      <div className="pdf-title"><strong>{title}</strong><span>Documento original, página por página, como foi publicado no PNCP</span></div>
      <div className="pdf-legend"><span className="lg lg-term">Palavra-chave</span><span className="lg lg-ev">Evidência</span><span className="lg lg-search">Busca</span>{state === "ready" && <span className="pdf-count">{termCount} {termCount === 1 ? "marcação" : "marcações"}</span>}</div>
      {state === "ready" && <span className="pdf-count">Página {current} de {pages.length}</span>}
      <div className="pdf-zoom" role="group" aria-label="Zoom">
        <button type="button" aria-label="Diminuir" onClick={() => setZoom((value) => ZOOMS[Math.max(0, ZOOMS.indexOf(value) - 1)])}><Minus size={13}/></button>
        <span>{Math.round(zoom * 100)}%</span>
        <button type="button" aria-label="Aumentar" onClick={() => setZoom((value) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(value) + 1)])}><Plus size={13}/></button>
      </div>
      <a className="button button-primary" href={downloadHref}><Download size={13}/> Baixar</a>
    </div>
    <div className="pdf-scroll" ref={scroller} onScroll={onScroll} style={{ ["--z" as string]: zoom }} tabIndex={0} aria-label="Páginas do edital">
      {state === "loading" && <div className="pdf-msg">Carregando o documento do PNCP…</div>}
      {state === "not-pdf" && <div className="pdf-msg">Este arquivo não é um PDF (pode ser DOCX ou ZIP). Use o botão Baixar para abrir no seu computador.</div>}
      {state === "error" && <div className="pdf-msg">Não foi possível abrir o arquivo: {message}</div>}
      {state === "ready" && pages.map((page) => <div key={page.n} className="pdf-page" style={{ aspectRatio: String(page.ratio) }} ref={(node) => { if (node) pageRefs.current.set(page.n, node); else pageRefs.current.delete(page.n); }}>
        <canvas ref={(node) => { if (node) canvasRefs.current.set(page.n, node); else canvasRefs.current.delete(page.n); }} aria-label={`Página ${page.n}`}/>
        <div className="pdf-overlay">{marks.filter((mark) => mark.page === page.n).map((mark) => <div key={mark.key} className={`pdf-mark ${mark.kind}`} title={mark.label} style={{ left: `${mark.x}%`, top: `${mark.y}%`, width: `${mark.w}%`, height: `${mark.h}%` }}/>)}</div>
        <span className="pdf-pn">Página {page.n} de {pages.length}</span>
      </div>)}
    </div>
  </section>;
});

function boxOf(found: Line[]): Box {
  const x = Math.min(...found.map((line) => line.x)); const y = Math.min(...found.map((line) => line.y));
  const x2 = Math.max(...found.map((line) => line.x + line.w)); const y2 = Math.max(...found.map((line) => line.y + line.h));
  return { x: x - 0.8, y: y - 0.3, w: x2 - x + 1.6, h: y2 - y + 0.6 };
}
