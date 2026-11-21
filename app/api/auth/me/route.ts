import { NextResponse } from "next/server";
import { hasOpenAIConfig, hasSupabaseConfig } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    accessMode: "public",
    loginRequired: false,
    configured: hasSupabaseConfig(),
    aiConfigured: hasOpenAIConfig(),
  }, { headers: { "cache-control": "no-store" } });
}
