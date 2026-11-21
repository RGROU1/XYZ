import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import OpenAI from "openai";

export type DatabaseClient = SupabaseClient<any, "public", any>;

export function getSupabaseAdmin(): DatabaseClient {
  const url = process.env.SUPABASE_URL;
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY);
  if (!url || !serviceKey) {
    throw new Error("Supabase ainda não configurado. Configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.");
  }
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { "X-Client-Info": "sisnacmed-radar/1.0" } },
  });
}

export function hasSupabaseConfig() {
  return Boolean(process.env.SUPABASE_URL && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY));
}

export function hasOpenAIConfig() {
  return Boolean(process.env.OPENAI_API_KEY);
}

export function getOpenAIClient() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Configure OPENAI_API_KEY no ambiente do projeto.");
  return new OpenAI({ apiKey });
}
