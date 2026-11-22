import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { syncPncp } from "@/lib/server/ingestion";
import { rescoreAll } from "@/lib/server/rescore";
import { runPendingTriage } from "@/lib/server/triage-run";

export const runtime = "nodejs";
// Região São Paulo: a API de arquivos e itens do PNCP falhou a partir dos EUA (itens vazios em 40 de 40 editais em 22/11/2026).
export const preferredRegion = "gru1";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Teto de lotes por semana: cada lote lê cerca de 60 páginas do PNCP em até 4 minutos. */
const MAX_BATCHES = Math.max(1, Math.min(80, Number(process.env.RADAR_MAX_LOTES ?? 40) || 40));
/** Pausa entre um lote e o próximo, para não pressionar o PNCP (HTTP 429) nem o banco. */
const BATCH_PAUSE_MS = 20000;

function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/**
 * Endereço do próximo lote. Usa o domínio de produção (variável de sistema da Vercel), porque o endereço
 * da própria implantação (xxx-hash.vercel.app) fica atrás da Proteção de Implantação e devolve 401.
 */
function chainBase(request: NextRequest) {
  const explicit = process.env.RADAR_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (production) return `https://${production}`;
  return request.nextUrl.origin;
}

/** Dispara o próximo lote e não espera ele terminar (só a entrega da chamada). */
async function chainNextBatch(request: NextRequest, next: number) {
  const url = new URL("/api/scheduled/ingestion", chainBase(request));
  url.searchParams.set("lote", String(next));
  await new Promise((resolve) => setTimeout(resolve, BATCH_PAUSE_MS));
  // 8 s bastam para o próximo lote ser aceito e registrar a coleta; a resposta completa não é esperada.
  const status = await fetch(url, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, signal: AbortSignal.timeout(8000) })
    .then((response) => String(response.status))
    .catch((error) => (error instanceof Error && error.name === "TimeoutError" ? "aceito" : "falhou"));
  console.log(`[coleta] lote ${next} disparado em ${url.origin}: ${status}`);
}

/**
 * Coleta semanal em lotes controlados.
 * O Vercel Cron chama uma vez por semana (vercel.json, segunda 9h UTC) sem "lote": começa uma varredura nova.
 * Cada lote lê parte do PNCP dentro do limite de tempo da função; se a varredura não terminou, ele chama o
 * próximo lote, até MAX_BATCHES. Assim a carga fica concentrada num dia, sem processamento contínuo.
 */
export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "Configure CRON_SECRET para habilitar a coleta automática." }, { status: 503 });
  if (!authorized(request)) return NextResponse.json({ error: "Credencial de agendamento inválida." }, { status: 401 });
  const batch = Math.max(1, Number(request.nextUrl.searchParams.get("lote") ?? 1) || 1);
  try {
    const started = Date.now();
    const result = await syncPncp("agendada", { freshSweep: batch === 1 });
    // Leitura por contexto (IA) dos editais da saúde sem âncora, com o tempo que sobrar.
    const triage = await runPendingTriage(250000 - (Date.now() - started)).catch((error) => ({ error: error instanceof Error ? error.message : "falha na triagem" }));
    const continues = !result.scanComplete && batch < MAX_BATCHES;
    // O recálculo da base inteira roda só no último lote da semana.
    const rescore = !continues && Date.now() - started < 200000 ? await rescoreAll().catch(() => null) : null;
    if (continues) await chainNextBatch(request, batch + 1);
    return NextResponse.json({ ok: true, lote: batch, proximo_lote: continues ? batch + 1 : null, ...result, triage, rescored: rescore?.updated ?? null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha na sincronização agendada.";
    // Falha de um lote (ex.: PNCP fora do ar) tenta mais uma vez no próximo lote, dentro do teto semanal.
    if (batch < MAX_BATCHES) await chainNextBatch(request, batch + 1);
    return NextResponse.json({ error: message, lote: batch }, { status: 502 });
  }
}
