/**
 * The app's public base URL, chosen by environment.
 *
 * One config (the local functions/.env, and the prod Edge secrets) carries BOTH
 * DEV_APP_URL and LIVE_APP_URL; this returns whichever matches the current
 * environment, so the same config serves local dev and production without any
 * per-reader branching. Every function that builds an app link (collection-invite
 * accept URL, alert-dispatcher email links) or validates a redirect origin
 * (stripe-create-checkout / stripe-create-portal) resolves through here so the
 * value can't drift between them.
 *
 * Environment detection: Supabase injects SUPABASE_URL into every function — it is
 * http on the local stack (http://kong:8000 / http://127.0.0.1:54321) and
 * https://<ref>.supabase.co in production, so an https origin means prod.
 *
 * The trailing slash is stripped so `${base}/accept-invite` never double-slashes
 * and the Stripe exact-origin allowlist match isn't thrown off by one.
 *
 * Returns undefined when the selected variable is unset — callers keep their own
 * fail-soft (collection-invite) or fallback (stripe) behavior.
 */
export function resolveAppUrl(): string | undefined {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const isProd = supabaseUrl.startsWith("https://");
  const raw = (isProd
    ? Deno.env.get("LIVE_APP_URL")
    : Deno.env.get("DEV_APP_URL"))?.trim();
  return raw ? raw.replace(/\/+$/, "") : undefined;
}
