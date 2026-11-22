import { NextRequest, NextResponse } from "next/server";

export function jsonError(message: string, status = 400, code?: string) {
  return NextResponse.json({ error: message, ...(code ? { code } : {}) }, { status });
}

export function routeFailure(error: unknown) {
  const message = error instanceof Error ? error.message : "Falha inesperada no servidor.";
  return NextResponse.json({ error: message }, { status: 500 });
}

export function rejectCrossSiteMutation(request: NextRequest) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  let parsed: URL;
  try { parsed = new URL(origin || ""); }
  catch { return NextResponse.json({ error: "Origem de requisição inválida." }, { status: 403 }); }
  const localHttp = parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname);
  if ((!localHttp && parsed.protocol !== "https:") || (fetchSite && fetchSite !== "same-origin")) {
    return NextResponse.json({ error: "A operação deve ser iniciada pela aplicação SisnacMed." }, { status: 403 });
  }
  return null;
}
