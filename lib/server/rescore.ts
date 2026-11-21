import { createHash } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { scoreBySegment } from "@/lib/server/scoring";

type Stored = { id: string; objeto: string | null; aderencia_percentual: number | null; segmento_principal_id: string | null; termos_encontrados: string[] | null };

/**
 * Recalcula a aderência de todos os editais da base com o vocabulário ativo do Mapa de termos.
 * A coleta só pontua o que ela traz; sem este passo, editais já gravados ficam com a nota do vocabulário antigo.
 * O texto pontuado é o mesmo da coleta: objeto + informação complementar, gravados em licitacoes.objeto.
 */
type TermRow = { id: string; termo: string; peso: number; grupo_vocabulario_id: string; tipo: string | null; ativo: boolean };
type SegmentRow = { id: string; nome: string; grupo_vocabulario_id: string };

/** Assinatura do vocabulário: muda sempre que um termo é criado, editado, ligado, desligado ou apagado (no site ou direto no Supabase). */
function signature(terms: TermRow[], segments: SegmentRow[]) {
  const lines = [...terms.map((t) => `${t.id}|${t.grupo_vocabulario_id}|${t.termo}|${t.peso}|${t.tipo ?? ""}|${t.ativo}`).sort(), ...segments.map((s) => `seg|${s.id}|${s.grupo_vocabulario_id}`).sort()];
  return createHash("sha1").update(lines.join("\n")).digest("hex");
}

async function loadVocabulary() {
  const db = getSupabaseAdmin();
  const [{ data: all, error: termError }, { data: segments, error: segmentError }] = await Promise.all([
    db.from("mapa_termos").select("id,termo,peso,grupo_vocabulario_id,tipo,ativo"),
    db.from("segmentos").select("id,nome,grupo_vocabulario_id"),
  ]);
  if (termError) throw new Error("Não foi possível ler o mapa de termos.");
  if (segmentError || !segments?.length) throw new Error("Não foi possível ler os segmentos.");
  return { all: (all ?? []) as TermRow[], segments: segments as SegmentRow[] };
}

async function readConnector() {
  const { data } = await getSupabaseAdmin().from("conectores_fonte").select("id,config_json").eq("codigo", "pncp").maybeSingle();
  return data as { id: string; config_json: Record<string, unknown> | null } | null;
}

/**
 * Confere se o Mapa de termos mudou desde o último recálculo (inclusive edições feitas direto na tabela do Supabase)
 * e, se mudou, recalcula a aderência da base. Sem mudança, custa duas leituras pequenas.
 */
export async function rescoreIfVocabularyChanged() {
  const vocab = await loadVocabulary();
  const connector = await readConnector();
  if (connector?.config_json?.vocabulario_assinatura === signature(vocab.all, vocab.segments)) return null;
  return rescoreAll(vocab);
}

export async function rescoreAll(preloaded?: { all: TermRow[]; segments: SegmentRow[] }) {
  const db = getSupabaseAdmin();
  const vocab = preloaded ?? await loadVocabulary();
  const terms = vocab.all.filter((term) => term.ativo);
  const segments = vocab.segments;
  const rows: Stored[] = [];
  for (let offset = 0; offset < 50000; offset += 1000) {
    const { data, error } = await db.from("licitacoes").select("id,objeto,aderencia_percentual,segmento_principal_id,termos_encontrados").order("id").range(offset, offset + 999);
    if (error) throw new Error("Não foi possível ler os editais.");
    rows.push(...((data ?? []) as Stored[]));
    if (!data || data.length < 1000) break;
  }

  const changed: Array<{ id: string; update: Record<string, unknown>; segments: Array<{ segmento_id: string; aderencia_percentual: number }> }> = [];
  let withScore = 0;
  for (const row of rows) {
    const text = row.objeto ?? "";
    const scores = scoreBySegment(text, terms, segments);
    const primary = scores[0];
    const score = primary?.score ?? 0;
    if (score > 0) withScore += 1;
    const found = score > 0 ? primary.terms : [];
    const segment = score > 0 ? primary.segmentId : null;
    const same = Number(row.aderencia_percentual ?? 0) === score && (row.segmento_principal_id ?? null) === segment
      && JSON.stringify(row.termos_encontrados ?? []) === JSON.stringify(found);
    if (same) continue;
    const excerpt = text.slice(0, 450);
    changed.push({
      id: row.id,
      update: { aderencia_percentual: score, segmento_principal_id: segment, termos_encontrados: found, evidencias_json: found.map((termo) => ({ termo, fonte: "objeto da contratação no PNCP", trecho: excerpt })) },
      segments: scores.filter((entry) => entry.score > 0).map((entry) => ({ segmento_id: entry.segmentId, aderencia_percentual: entry.score })),
    });
  }

  for (let index = 0; index < changed.length; index += 20) {
    const slice = changed.slice(index, index + 20);
    const results = await Promise.all(slice.map((item) => db.from("licitacoes").update(item.update).eq("id", item.id)));
    const failed = results.find((result) => result.error);
    if (failed?.error) throw new Error(`Erro ao gravar a nova aderência: ${failed.error.message}`);
  }
  const ids = changed.map((item) => item.id);
  for (let offset = 0; offset < ids.length; offset += 300) {
    const { error } = await db.from("licitacao_segmentos").delete().in("licitacao_id", ids.slice(offset, offset + 300));
    if (error) throw new Error("Erro ao limpar a classificação por segmento.");
  }
  const mappings = changed.flatMap((item) => item.segments.map((entry) => ({ licitacao_id: item.id, ...entry })));
  for (let offset = 0; offset < mappings.length; offset += 300) {
    const { error } = await db.from("licitacao_segmentos").upsert(mappings.slice(offset, offset + 300), { onConflict: "licitacao_id,segmento_id" });
    if (error) throw new Error(`Erro ao gravar a classificação por segmento: ${error.message}`);
  }
  const connector = await readConnector();
  if (connector) await db.from("conectores_fonte").update({ config_json: { ...(connector.config_json ?? {}), vocabulario_assinatura: signature(vocab.all, segments), vocabulario_recalculado_em: new Date().toISOString() } }).eq("id", connector.id);
  return { total: rows.length, updated: changed.length, withScore, terms: terms.length };
}
