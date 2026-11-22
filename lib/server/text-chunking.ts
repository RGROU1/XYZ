import { getEncoding } from "js-tiktoken";

const encoding = getEncoding("cl100k_base");
const MAX_CHUNK_TOKENS = 1000;
const OVERLAP_TOKENS = 150;

export function splitTextByTokens(text: string): string[] {
  const cleaned = text.replace(/\u0000/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!cleaned) return [];

  const tokens = encoding.encode(cleaned, "all");
  const chunks: string[] = [];
  for (let start = 0; start < tokens.length;) {
    let end = Math.min(tokens.length, start + MAX_CHUNK_TOKENS);
    let content = "";
    while (end > start) {
      content = encoding.decode(tokens.slice(start, end)).trim();
      if (encoding.encode(content, "all").length <= MAX_CHUNK_TOKENS) break;
      end -= 1;
    }
    if (end <= start) break;
    if (content.length > 40) chunks.push(content);
    if (end >= tokens.length) break;
    start = end - OVERLAP_TOKENS;
  }
  return chunks;
}
