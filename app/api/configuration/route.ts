import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { hasSupabaseConfig } from "@/lib/server/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function localSetup(request: NextRequest) {
  return process.env.NODE_ENV === "development" &&
    ["127.0.0.1", "localhost"].includes(request.nextUrl.hostname);
}

export async function GET(request: NextRequest) {
  return NextResponse.json({
    configured: hasSupabaseConfig(),
    localSetup: localSetup(request),
    supabaseUrl: localSetup(request) ? process.env.SUPABASE_URL ?? "" : "",
  }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!localSetup(request)) return NextResponse.json({ error: "Configuração disponível na instalação local." }, { status: 404 });
  if (request.headers.get("origin") !== `http://${request.headers.get("host")}` ||
      ![null, "same-origin"].includes(request.headers.get("sec-fetch-site"))) {
    return NextResponse.json({ error: "Abra a configuração pelo Radar local." }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body.supabaseUrl !== "string" || typeof body.serviceKey !== "string") {
    return NextResponse.json({ error: "Informe o endereço e a chave do Supabase." }, { status: 400 });
  }
  let url: URL;
  try { url = new URL(body.supabaseUrl.trim()); }
  catch { return NextResponse.json({ error: "Endereço do Supabase inválido." }, { status: 400 }); }
  const key = body.serviceKey.trim();
  const openaiKey = typeof body.openaiKey === "string" ? body.openaiKey.trim() : "";
  if (url.protocol !== "https:" || !/^[a-z0-9]+\.supabase\.co$/.test(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.port || url.pathname !== "/" ||
      !/^[A-Za-z0-9._-]{30,8192}$/.test(key) ||
      (openaiKey && !/^sk-[A-Za-z0-9_-]{10,1024}$/.test(openaiKey))) {
    return NextResponse.json({ error: "Confira a URL do projeto e as chaves informadas." }, { status: 400 });
  }
  const secretKey = key.startsWith("sb_secret_");
  let serviceRole = false;
  try { serviceRole = JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString()).role === "service_role"; }
  catch { /* Chaves secretas novas não são JWT. */ }
  if (!secretKey && !serviceRole) return NextResponse.json({ error: "Use a chave secreta do servidor ou a chave service_role do projeto." }, { status: 400 });
  try {
    const db = createClient(url.origin, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(12000) }) },
    });
    const result = await db.from("segmentos").select("id", { count: "exact", head: true });
    if (result.error) return NextResponse.json({ error: "O Supabase recusou a conexão ou a tabela segmentos está indisponível. Confira a chave e o projeto." }, { status: 422 });
    const file = join(process.cwd(), ".env.local");
    let contents = "";
    try { contents = await readFile(file, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const values: Record<string, string> = { SUPABASE_URL: url.origin, SUPABASE_SERVICE_ROLE_KEY: key };
    if (openaiKey) values.OPENAI_API_KEY = openaiKey;
    for (const [name, value] of Object.entries(values)) {
      const line = new RegExp(`^${name}=.*$`, "m");
      contents = line.test(contents) ? contents.replace(line, () => `${name}=${value}`) : `${contents.trimEnd()}\n${name}=${value}\n`;
    }
    const temporary = `${file}.${randomUUID()}.tmp`;
    await writeFile(temporary, contents, { mode: 0o600 });
    await rename(temporary, file);
    Object.assign(process.env, values);
    return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Não foi possível validar ou salvar a conexão. Verifique sua internet e tente novamente." }, { status: 503 });
  }
}
