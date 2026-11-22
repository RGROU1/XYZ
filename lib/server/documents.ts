import { refFromControl } from "./pncp-files";
import { createHash } from "node:crypto";
import { splitTextByTokens } from "@/lib/server/text-chunking";
import mammoth from "mammoth";
import pdf from "pdf-parse";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { normalizeTerm, scoreOpportunity } from "@/lib/server/scoring";

const MAX_DOCUMENTS = 10;
const MAX_BYTES = 20 * 1024 * 1024;

export function allowedPncpUrl(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !(url.hostname === "pncp.gov.br" || url.hostname.endsWith(".pncp.gov.br"))) return null;
    return url;
  } catch {
    return null;
  }
}

function sectionForText(text: string) {
  const knownSection = /\b(TERMO DE REFER[ÊE]NCIA|ESTUDO T[ÉE]CNICO PRELIMINAR|ESPECIFICAÇÕES T[ÉE]CNICAS|DESCRIÇÃO DOS ITENS|CRIT[ÉE]RIOS DE JULGAMENTO|HABILITAÇÃO|PRAZO E LOCAL DE ENTREGA|OBRIGAÇÕES DA CONTRATADA|OBRIGAÇÕES DA CONTRATANTE|CONDIÇÕES DE PAGAMENTO|ANEXO\s+[IVXLCDM\d]+)\b/i;
  for (const line of text.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)) {
    const normalized = line.replace(/^[-–—\d.\s]+/, "").trim();
    if (normalized.length >= 5 && normalized.length <= 120 && knownSection.test(normalized)) return normalized.slice(0, 120);
  }
  return null;
}

async function extractPdf(buffer: Buffer) {
  let pageNumber = 0;
  const parsed = await pdf(buffer, {
    pagerender: async (pageData: any) => {
      pageNumber += 1;
      const content = await pageData.getTextContent({ normalizeWhitespace: true, disableCombineTextItems: false });
      let lastY: number | null = null;
      let lines = "";
      for (const item of content.items ?? []) {
        if (!item || typeof item.str !== "string") continue;
        const y = Array.isArray(item.transform) ? item.transform[5] : null;
        if (lastY !== null && y !== null && lastY !== y) lines += "\n";
        lines += `${item.str} `;
        if (y !== null) lastY = y;
      }
      return `\n[[PAGE:${pageNumber}]]\n${lines}`;
    },
  });
  const pages = String(parsed.text || "").split(/\[\[PAGE:(\d+)\]\]/).reduce<Array<{ page: number | null; text: string }>>((acc, value, index, all) => {
    if (index % 2 === 1) {
      const page = Number(value);
      acc.push({ page: Number.isFinite(page) ? page : null, text: all[index + 1] ?? "" });
    }
    return acc;
  }, []);
  if (!pages.length && parsed.text?.trim()) pages.push({ page: null, text: parsed.text });
  return { pages, pageCount: Number(parsed.numpages || pageNumber || pages.length) };
}

async function extractDocx(buffer: Buffer) {
  const parsed = await mammoth.extractRawText({ buffer });
  const text = String(parsed.value || "").trim();
  return { pages: text ? [{ page: null, text }] : [], pageCount: 0 };
}

export async function fetchPncpFile(url: URL) {
  let nextUrl = url;
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    if (!allowedPncpUrl(nextUrl.toString())) throw new Error("O PNCP redirecionou o anexo para um domínio não autorizado.");
    const get = () => fetch(nextUrl, { cache: "no-store", signal: AbortSignal.timeout(45000), redirect: "manual", headers: { accept: "application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/octet-stream" } });
    let response = await get();
    // Uma nova tentativa quando o PNCP responde 5xx (instabilidade passageira).
    if (response.status >= 500) { await new Promise((resolve) => setTimeout(resolve, 1500)); response = await get(); }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || redirects === 5) throw new Error("Redirecionamento inválido ao baixar o anexo.");
      nextUrl = new URL(location, nextUrl);
      continue;
    }
    return response;
  }
  throw new Error("O anexo excedeu o limite de redirecionamentos.");
}

function itemName(item: Record<string, unknown>, index: number) {
  return String(item.titulo || item.nomeArquivo || item.nome || item.tipoDocumentoNome || `Anexo ${index + 1}`).slice(0, 240);
}

export async function processOpportunityDocuments(licitacaoId: string) {
  const db = getSupabaseAdmin();
  const { data: opportunity, error: opportunityError } = await db.from("licitacoes").select("id,chave_unica,objeto,fonte_json,analise_json,evidencias_json,termos_encontrados").eq("id", licitacaoId).maybeSingle();
  if (opportunityError || !opportunity) throw new Error("Licitação não encontrada.");
  const source = (opportunity.fonte_json || {}) as Record<string, any>;
  const org = source.orgaoEntidade || {};
  const cnpj = String(org.cnpj || String(opportunity.chave_unica).split("-")[0] || "").replace(/\D/g, "");
  const year = Number(source.anoCompra || String(opportunity.chave_unica).match(/\/(\d{4})$/)?.[1] || 0);
  const fallbackSequence = Number(source.sequencialCompra || String(opportunity.chave_unica).match(/-(\d+)\/\d{4}$/)?.[1] || 0);
  const official = refFromControl(source.numeroControlePNCP) ?? refFromControl(opportunity.chave_unica);
  const sequence = official?.sequence ?? fallbackSequence;
  if (!/^\d{14}$/.test(cnpj) || !year || !sequence) throw new Error("Os dados do processo no PNCP não permitem consultar os anexos.");

  const attachmentsUrl = `https://pncp.gov.br/pncp-api/v1/orgaos/${cnpj}/compras/${year}/${sequence}/arquivos`;
  const fetchList = (url: string) => fetch(url, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20000) });
  let response = await fetchList(attachmentsUrl);
  // 5xx: espera e tenta o endereço alternativo do mesmo serviço.
  if (response.status >= 500) { await new Promise((resolve) => setTimeout(resolve, 1500)); response = await fetchList(attachmentsUrl.replace("/pncp-api/v1/", "/api/pncp/v1/")); }
  if (!response.ok) throw new Error(`PNCP não forneceu a lista de anexos (HTTP ${response.status}).`);
  const body = await response.json();
  const attachments: Array<Record<string, any>> = Array.isArray(body) ? body : Array.isArray(body.data) ? body.data : [];
  if (!attachments.length) return { found: 0, processed: 0, skipped: 0, pages: 0 };

  const { data: terms, error: termsError } = await db.from("mapa_termos").select("termo,peso,grupo_vocabulario_id,ativo,tipo").eq("ativo", true);
  const { data: segments, error: segmentsError } = await db.from("segmentos").select("id,nome,grupo_vocabulario_id");
  if (termsError || segmentsError || !segments) throw new Error("Não foi possível carregar o vocabulário para destacar evidências.");
  const { data: bucket } = await db.storage.getBucket("licitacoes");
  if (!bucket) {
    const { error } = await db.storage.createBucket("licitacoes", { public: false, fileSizeLimit: MAX_BYTES, allowedMimeTypes: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/octet-stream"] });
    if (error && !error.message.toLowerCase().includes("already exists")) throw new Error("Não foi possível preparar o armazenamento privado de editais.");
  }

  let processed = 0;
  let skipped = 0;
  let pageTotal = 0;
  const fullTexts: string[] = [];
  const newEvidence: Array<Record<string, string | number>> = [];
  const newTerms = new Set<string>();
  const pdfItems = attachments.slice(0, MAX_DOCUMENTS);
  for (let index = 0; index < pdfItems.length; index += 1) {
    const item = pdfItems[index];
    const sourceUrl = allowedPncpUrl(item.url || item.uri || item.link);
    const name = itemName(item, index);
    if (!sourceUrl) {
      skipped += 1;
      continue;
    }
    const descriptor = `${itemName(item, index)} ${String(item.tipoDocumentoNome || item.mimeType || item.tipoDocumento || "")}`.toLowerCase();
    const looksPdf = /\.pdf(?:$|[?#])/i.test(sourceUrl.pathname + sourceUrl.search) || /pdf/i.test(descriptor);
    const looksDocx = /\.docx(?:$|[?#])/i.test(sourceUrl.pathname + sourceUrl.search) || /docx|wordprocessingml/i.test(descriptor);
    if (!looksPdf && !looksDocx) {
      skipped += 1;
      await db.from("edital_documentos").upsert({ licitacao_id: licitacaoId, documento_nome: name, url_origem: sourceUrl.toString(), status_processamento: "ignorado", mensagem_erro: "Formato não suportado; são processados PDF e DOCX." }, { onConflict: "licitacao_id,url_origem" });
      continue;
    }
    const { data: previous } = await db.from("edital_documentos").select("id,status_processamento").eq("licitacao_id", licitacaoId).eq("url_origem", sourceUrl.toString()).maybeSingle();
    if (previous?.status_processamento === "concluido") {
      skipped += 1;
      continue;
    }
    const { data: documentRow, error: documentError } = await db.from("edital_documentos").upsert({ licitacao_id: licitacaoId, documento_nome: name, url_origem: sourceUrl.toString(), status_processamento: "processando", mensagem_erro: null }, { onConflict: "licitacao_id,url_origem" }).select("id").single();
    if (documentError || !documentRow) throw new Error("Não foi possível registrar o processamento do anexo no banco.");
    try {
      const fileResponse = await fetchPncpFile(sourceUrl);
      if (!fileResponse.ok) throw new Error(`Download do anexo retornou HTTP ${fileResponse.status}.`);
      const contentLength = Number(fileResponse.headers.get("content-length") || 0);
      if (contentLength > MAX_BYTES) throw new Error("Arquivo excede o limite de 20 MiB.");
      const buffer = Buffer.from(await fileResponse.arrayBuffer());
      if (buffer.byteLength > MAX_BYTES) throw new Error("Arquivo excede o limite de 20 MiB.");
      const isPdf = buffer.length >= 5 && buffer.subarray(0, 4).toString("ascii") === "%PDF";
      const isDocx = buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
      if ((!looksPdf || !isPdf) && (!looksDocx || !isDocx)) throw new Error("O conteúdo baixado não corresponde a um PDF ou DOCX válido.");
      const sha = createHash("sha256").update(buffer).digest("hex");
      const isPdfFile = isPdf;
      const mimeType = isPdfFile ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const extracted = isPdf ? await extractPdf(buffer) : await extractDocx(buffer);
      pageTotal += extracted.pageCount;
      const chunks = extracted.pages.flatMap((page) => splitTextByTokens(page.text).map((content) => ({ page: page.page, section: sectionForText(content), content })));
      // PDF digitalizado (só imagem) segue sem texto local: a API do Claude lê as páginas como imagem.
      if (!chunks.length && !isPdf) throw new Error("O documento não contém texto extraível.");
      const storagePath = `pncp/${licitacaoId}/${sha}.${isPdfFile ? "pdf" : "docx"}`;
      const { error: storageError } = await db.storage.from("licitacoes").upload(storagePath, buffer, { contentType: mimeType, upsert: true, cacheControl: "3600" });
      if (storageError) throw new Error("Não foi possível salvar o documento no bucket privado do Supabase.");
      await db.from("edital_chunks").delete().eq("documento_id", documentRow.id);
      const chunkRows = chunks.map((chunk, chunkIndex) => {
        const normalizedContent = normalizeTerm(chunk.content);
        const matched = (terms ?? []).filter((term) => normalizedContent.includes(normalizeTerm(term.termo))).map((term) => term.termo);
        matched.forEach((term) => newTerms.add(term));
        if (matched.length) newEvidence.push({ termo: matched[0], fonte: name, pagina: chunk.page ?? "sem paginação", secao: chunk.section ?? "seção não identificada", trecho: chunk.content.slice(0, 450) });
        return { licitacao_id: licitacaoId, documento_id: documentRow.id, documento_nome: name, pagina: chunk.page, secao: chunk.section, chunk_index: chunkIndex, conteudo: chunk.content, destaque_relevante: matched.length > 0 };
      });
      for (let offset = 0; offset < chunkRows.length; offset += 50) {
        const { error } = await db.from("edital_chunks").insert(chunkRows.slice(offset, offset + 50));
        if (error) throw new Error(`Não foi possível salvar o texto extraído: ${error.message}`);
      }
      const { error: doneError } = await db.from("edital_documentos").update({ status_processamento: "concluido", paginas: extracted.pageCount || null, storage_path: storagePath, mime_type: mimeType, sha256: sha, mensagem_erro: null }).eq("id", documentRow.id);
      if (doneError) throw new Error("Não foi possível concluir o registro do documento.");
      fullTexts.push(chunks.map((chunk) => chunk.content).join("\n"));
      processed += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Falha desconhecida ao processar o documento.";
      await db.from("edital_documentos").update({ status_processamento: "erro", mensagem_erro: message.slice(0, 500) }).eq("id", documentRow.id);
      throw new Error(`${name}: ${message}`);
    }
  }

  if (processed) {
    await mergeEvidence(licitacaoId, opportunity, fullTexts, terms ?? [], segments, newEvidence, newTerms);
  }
  return { found: attachments.length, processed, skipped: skipped + Math.max(0, attachments.length - MAX_DOCUMENTS), pages: pageTotal };
}

type Term = { termo: string; peso?: number | null; grupo_vocabulario_id: string; ativo?: boolean | null; tipo?: string | null };
type Segment = { id: string; nome: string; grupo_vocabulario_id: string | null };

/**
 * Junta as evidências achadas nos anexos às que já existem. Edital avaliado pelo motor neuro-simbólico mantém
 * a nota e o segmento da leitura semântica; só os de regras antigas são recalculados pelo texto completo.
 */
async function mergeEvidence(licitacaoId: string, opportunity: Record<string, any>, fullTexts: string[], terms: Term[], segments: Segment[], newEvidence: Array<Record<string, string | number>>, newTerms: Set<string>) {
  const db = getSupabaseAdmin();
  const previous = Array.isArray(opportunity.evidencias_json) ? opportunity.evidencias_json as Array<Record<string, unknown>> : [];
  const kept = previous.filter((entry) => !entry.pagina);
  const termos = Array.from(new Set([...(opportunity.termos_encontrados ?? []), ...newTerms]));
  const neuro = String(opportunity.analise_json?.versao_motor || "").startsWith("neuro");
  if (neuro) {
    await db.from("licitacoes").update({ sinal_em_anexo: newEvidence.length > 0, termos_encontrados: termos, evidencias_json: [...kept, ...newEvidence.slice(0, 30)] }).eq("id", licitacaoId);
    return;
  }
  const score = scoreOpportunity(`${opportunity.objeto}\n${fullTexts.join("\n")}`, terms as any, segments as any);
  await db.from("licitacoes").update({ segmento_principal_id: score.segmentId, aderencia_percentual: score.score, sinal_em_anexo: newEvidence.length > 0, termos_encontrados: Array.from(new Set([...score.matches.map((term) => term.termo), ...newTerms])), evidencias_json: [...kept, ...newEvidence.slice(0, 30)] }).eq("id", licitacaoId);
  await db.from("licitacao_segmentos").delete().eq("licitacao_id", licitacaoId);
  if (score.all.length) await db.from("licitacao_segmentos").insert(score.all.map((entry) => ({ licitacao_id: licitacaoId, segmento_id: entry.segmentId, aderencia_percentual: entry.score })));
}

export async function ensureBucket() {
  const db = getSupabaseAdmin();
  const { data: bucket } = await db.storage.getBucket("licitacoes");
  if (!bucket) {
    const { error } = await db.storage.createBucket("licitacoes", { public: false, fileSizeLimit: MAX_BYTES, allowedMimeTypes: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/octet-stream"] });
    if (error && !error.message.toLowerCase().includes("already exists")) throw new Error("Não foi possível preparar o armazenamento privado de editais.");
  }
}

/**
 * Processa um arquivo que o usuário enviou pelo Radar (já no bucket privado): extrai o texto, grava os trechos
 * e registra o documento. Caminho independente do PNCP, para quando o PNCP não entrega o arquivo ao servidor.
 */
export async function ingestUploadedDocument(licitacaoId: string, storagePath: string, displayName: string) {
  const db = getSupabaseAdmin();
  if (!storagePath.startsWith(`upload/${licitacaoId}/`) || storagePath.includes("..")) throw new Error("Caminho de arquivo inválido.");
  const { data: opportunity, error: opportunityError } = await db.from("licitacoes").select("id,objeto,analise_json,evidencias_json,termos_encontrados").eq("id", licitacaoId).maybeSingle();
  if (opportunityError || !opportunity) throw new Error("Licitação não encontrada.");
  const { data: file, error: downloadError } = await db.storage.from("licitacoes").download(storagePath);
  if (downloadError || !file) throw new Error("O arquivo enviado não chegou ao armazenamento. Tente enviar de novo.");
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.byteLength > MAX_BYTES) throw new Error("Arquivo acima de 20 MB.");
  const isPdf = buffer.length >= 5 && buffer.subarray(0, 4).toString("ascii") === "%PDF";
  const isDocx = buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (!isPdf && !isDocx) { await db.storage.from("licitacoes").remove([storagePath]); throw new Error("O arquivo não é um PDF nem um DOCX."); }
  const name = displayName.replace(/[^\p{L}\p{N} ._()\-]+/gu, "_").slice(0, 200) || "Edital enviado";
  const mimeType = isPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const sha = createHash("sha256").update(buffer).digest("hex");
  const { data: terms } = await db.from("mapa_termos").select("termo,peso,grupo_vocabulario_id,ativo,tipo").eq("ativo", true);
  const { data: segments } = await db.from("segmentos").select("id,nome,grupo_vocabulario_id");
  const extracted = isPdf ? await extractPdf(buffer) : await extractDocx(buffer);
  const chunks = extracted.pages.flatMap((page) => splitTextByTokens(page.text).map((content) => ({ page: page.page, section: sectionForText(content), content })));
  const { data: documentRow, error: documentError } = await db.from("edital_documentos").upsert({ licitacao_id: licitacaoId, documento_nome: name, url_origem: `upload:${storagePath}`, storage_path: storagePath, mime_type: mimeType, sha256: sha, paginas: extracted.pageCount || null, status_processamento: "concluido", mensagem_erro: null }, { onConflict: "licitacao_id,url_origem" }).select("id").single();
  if (documentError || !documentRow) throw new Error(`Não foi possível registrar o documento: ${documentError?.message ?? "sem resposta"}`);
  await db.from("edital_chunks").delete().eq("documento_id", documentRow.id);
  const newEvidence: Array<Record<string, string | number>> = [];
  const newTerms = new Set<string>();
  const chunkRows = chunks.map((chunk, chunkIndex) => {
    const normalizedContent = normalizeTerm(chunk.content);
    const matched = (terms ?? []).filter((term) => term.tipo !== "exclusao" && normalizedContent.includes(normalizeTerm(term.termo))).map((term) => term.termo);
    matched.forEach((term) => newTerms.add(term));
    if (matched.length) newEvidence.push({ termo: matched[0], fonte: name, pagina: chunk.page ?? "sem paginação", secao: chunk.section ?? "seção não identificada", trecho: chunk.content.slice(0, 450) });
    return { licitacao_id: licitacaoId, documento_id: documentRow.id, documento_nome: name, pagina: chunk.page, secao: chunk.section, chunk_index: chunkIndex, conteudo: chunk.content, destaque_relevante: matched.length > 0 };
  });
  for (let offset = 0; offset < chunkRows.length; offset += 50) {
    const { error } = await db.from("edital_chunks").insert(chunkRows.slice(offset, offset + 50));
    if (error) throw new Error(`Não foi possível salvar o texto extraído: ${error.message}`);
  }
  await mergeEvidence(licitacaoId, opportunity, [chunks.map((chunk) => chunk.content).join("\n")], (terms ?? []) as Term[], (segments ?? []) as Segment[], newEvidence, newTerms);
  return { id: documentRow.id as string, name, pages: extracted.pageCount, chunks: chunkRows.length };
}
