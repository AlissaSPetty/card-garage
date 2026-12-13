import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSecret } from "astro:env/server";

let client: SupabaseClient | null = null;

/**
 * Server-only Supabase client using the service-role key. Public pages render
 * anonymously and catalog/sold-comp RLS grants are authenticated-only, so
 * anon-key reads would return nothing. The key never reaches the browser —
 * pages ship plain server-rendered HTML.
 *
 * Only read what the page deliberately publishes: card identity + TCGplayer
 * prices + sold comps. No BIN data, no Hot 24 for anonymous visitors (matches
 * Free-tier read rules) — don't add such reads here without reopening POST-03.
 */
export function getServiceClient(): SupabaseClient {
  if (client) return client;
  const url = clean(getSecret("SUPABASE_URL"));
  const key = clean(getSecret("SUPABASE_SERVICE_ROLE_KEY"));
  if (!url || !key) {
    throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for public-pages.");
  }
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

// Settings are read at request time through astro:env (declared in
// astro.config.mjs) — Workers has no process.env. Values are trimmed: a
// pasted trailing tab in PUBLIC_SITE_URL broke every canonical link on
// 2026-12-13.
function clean(raw: string | undefined): string | undefined {
  const v = raw?.trim();
  return v ? v : undefined;
}

export function siteUrl(): string {
  const raw = clean(getSecret("PUBLIC_SITE_URL")) ?? "http://localhost:4321";
  return raw.replace(/\/+$/, "");
}

export function appUrl(): string | null {
  const raw = clean(getSecret("PUBLIC_APP_URL"));
  return raw ? raw.replace(/\/+$/, "") : null;
}
