import { createClient, type SupabaseClient } from "@supabase/supabase-js";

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
  const url = import.meta.env.SUPABASE_URL ?? process.env.SUPABASE_URL;
  const key =
    import.meta.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for public-pages.");
  }
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

export function siteUrl(): string {
  const raw =
    import.meta.env.PUBLIC_SITE_URL ?? process.env.PUBLIC_SITE_URL ?? "http://localhost:4321";
  return raw.replace(/\/+$/, "");
}

export function appUrl(): string | null {
  const raw = import.meta.env.PUBLIC_APP_URL ?? process.env.PUBLIC_APP_URL ?? null;
  return raw ? raw.replace(/\/+$/, "") : null;
}
