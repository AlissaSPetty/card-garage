import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { ebayClientCredentialsToken } from "../_shared/listing/ebay_market.ts";
import type { PokemonCardCompSource } from "../_shared/listing/market_comps.ts";
import { ingestOneCardMarketComps } from "../_shared/listing/market_comps_ingest_card.ts";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

type CallerAuth = { ok: boolean; isCron: boolean; userId: string | null };

/**
 * Resolves both whether the caller is authorized AND how — cron-secret vs. a
 * real user's JWT. Production-readiness remediation Phase 8 (2026-07-14):
 * `force` (cooldown bypass) is now only honored for isCron callers, and a
 * JWT caller's userId feeds the per-user rate limit below — previously this
 * returned a bare boolean and any authenticated user could pass `force: true`
 * with no throttle at all.
 */
async function resolveCaller(req: Request): Promise<CallerAuth> {
  const cron =
    Deno.env.get("LISTING_CRON_SECRET") ??
      Deno.env.get("MARKET_COMPS_CRON_SECRET");
  const secretHeader = req.headers.get("x-cron-secret");
  if (cron && secretHeader === cron) return { ok: true, isCron: true, userId: null };

  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return { ok: false, isCron: false, userId: null };
  const bearer = auth.slice(7);
  if (cron && bearer === cron) return { ok: true, isCron: true, userId: null };

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const supabaseUser = createClient(url, anon, {
    global: { headers: { Authorization: auth } },
  });
  const { data: { user }, error } = await supabaseUser.auth.getUser();
  if (error || !user) return { ok: false, isCron: false, userId: null };
  return { ok: true, isCron: false, userId: user.id };
}

function cardFetchRateLimit(): { windowMinutes: number; limit: number } {
  const rawWindow = Number(Deno.env.get("MARKET_COMPS_CARD_FETCH_WINDOW_MINUTES") ?? "10");
  const windowMinutes =
    Number.isFinite(rawWindow) && rawWindow > 0 ? Math.min(60, rawWindow) : 10;
  const rawLimit = Number(Deno.env.get("MARKET_COMPS_CARD_FETCH_RATE_LIMIT") ?? "30");
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, rawLimit) : 30;
  return { windowMinutes, limit };
}

function ebayAppCredentials(): { appId: string; certId: string } | null {
  const appId = Deno.env.get("EBAY_APP_ID") ?? Deno.env.get("EBAY_CLIENT_ID");
  const certId =
    Deno.env.get("EBAY_CERT_ID") ?? Deno.env.get("EBAY_CLIENT_SECRET");
  if (!appId?.trim() || !certId?.trim()) return null;
  return { appId: appId.trim(), certId: certId.trim() };
}

function cooldownMinutes(): number {
  const raw = Deno.env.get("MARKET_COMPS_CARD_COOLDOWN_MINUTES")?.trim();
  const n = raw ? Number(raw) : 15;
  return Number.isFinite(n) && n >= 0 ? Math.min(24 * 60, Math.max(0, n)) : 15;
}

async function selectCompRows(admin: ReturnType<typeof serviceClient>, pokemonCardImageId: string) {
  const { data, error } = await admin
    .from("market_rss_cards")
    .select(
      "id, card_type, average_price_cents, updated_at, listing_url, price_cents_history, ebay_item_id, rss_title",
    )
    .eq("pokemon_card_image_id", pokemonCardImageId)
    .order("card_type", { ascending: true });

  if (error) throw new Error(error.message);
  return data ?? [];
}

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const caller = await resolveCaller(req);
  if (!caller.ok) {
    return json({ error: "Unauthorized" }, 401);
  }

  let body: { pokemon_card_image_id?: string; force?: boolean } = {};
  try {
    const t = await req.text();
    if (t) body = JSON.parse(t) as typeof body;
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const id =
    typeof body.pokemon_card_image_id === "string"
      ? body.pokemon_card_image_id.trim()
      : "";
  // force (cooldown bypass) is cron-only — a JWT caller can never skip the
  // cooldown, closing the abuse vector this phase fixes.
  const force = caller.isCron && Boolean(body.force);
  if (!id) {
    return json({ error: "Missing pokemon_card_image_id" }, 400);
  }

  const cdMin = cooldownMinutes();
  const cooldownMs = cdMin * 60 * 1000;
  const admin = serviceClient();

  // BIN comps are free product data since migration 20260811000000 (the
  // MVP-03 free-caller 403 lived here from 20260807000000 to 2026-07-17).
  // Any signed-in caller may trigger a live fetch — the per-card cooldown
  // and the per-user rate limit below are the remaining abuse guards; anon
  // callers still 401 in resolveCaller() (the rate limit needs a user id).

  const { data: latest, error: latestErr } = await admin
    .from("market_rss_cards")
    .select("updated_at")
    .eq("pokemon_card_image_id", id)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestErr) {
    return json({ error: latestErr.message }, 500);
  }

  const latestAt = latest?.updated_at
    ? new Date(String(latest.updated_at)).getTime()
    : null;

  if (
    !force &&
    latestAt != null &&
    Number.isFinite(latestAt) &&
    Date.now() - latestAt < cooldownMs
  ) {
    try {
      const rows = await selectCompRows(admin, id);
      const newestMs = rows.reduce((acc, r) => {
        const t = r.updated_at
          ? new Date(String(r.updated_at)).getTime()
          : 0;
        return Math.max(acc, t);
      }, 0);
      return json({
        ok: true,
        cached: true,
        cooldownMinutes: cdMin,
        fetchedAt: newestMs ? new Date(newestMs).toISOString() : null,
        rows,
        errors: [],
      });
    } catch (e) {
      return json({ error: (e as Error).message }, 500);
    }
  }

  // Per-user throttle on the live eBay fetch path (Phase 8, 2026-07-14): the
  // cooldown above only blocks re-fetching the SAME already-cached card —
  // it doesn't stop a user from rapidly viewing many different (never
  // cached) cards to run unbounded live Browse fetches. Cron callers are
  // exempt (they drive the batch crawl on its own schedule/spacing).
  if (!caller.isCron && caller.userId) {
    const rate = cardFetchRateLimit();
    const { data: allowed, error: throttleErr } = await admin.rpc(
      "consume_card_fetch_call",
      {
        p_user_id: caller.userId,
        p_window_minutes: rate.windowMinutes,
        p_limit: rate.limit,
      },
    );
    if (throttleErr) {
      return json({ error: throttleErr.message }, 500);
    }
    if (!allowed) {
      return json(
        { error: "Too many requests — please slow down and try again shortly." },
        429,
      );
    }
  }

  const creds = ebayAppCredentials();
  if (!creds) {
    return json(
      { error: "Missing EBAY_APP_ID and EBAY_CERT_ID (or EBAY_CLIENT_SECRET)" },
      500,
    );
  }

  // A user is waiting on this path — the token fetch (network call to eBay
  // unless the per-isolate cache is warm) and the two card reads are
  // independent, so run them concurrently instead of as three serial awaits.
  const [tokenSettled, cardRes, tierRes] = await Promise.all([
    ebayClientCredentialsToken(creds.appId, creds.certId).then(
      (t) => ({ token: t, error: null as string | null }),
      (e) => ({ token: null, error: (e as Error).message }),
    ),
    admin
      .from("pokemon_card_images")
      .select("id, name, card_set, card_number, tcgplayer_prices_by_finish, tcgplayer_price_cents")
      .eq("id", id)
      .maybeSingle(),
    admin
      .from("pokemon_card_market_refresh")
      .select("refresh_tier, low_value_excluded_at")
      .eq("pokemon_card_image_id", id)
      .maybeSingle(),
  ]);

  if (tokenSettled.token == null) {
    return json({ error: tokenSettled.error ?? "eBay token error" }, 502);
  }
  const token = tokenSettled.token;

  const { data: cardRow, error: cardErr } = cardRes;
  if (cardErr) {
    return json({ error: cardErr.message }, 500);
  }
  if (!cardRow) {
    return json({ error: "Card not found" }, 404);
  }

  const card = cardRow as PokemonCardCompSource;

  const tierRow = tierRes.data;

  const refreshTier =
    (tierRow?.refresh_tier as string | undefined)?.trim() || "normal";

  // Low-value exclusion (20260905000000): this card already had its baseline
  // fetch while priced < $0.99 and hasn't recovered — skip the live eBay call
  // and serve stored rows (same stale-while-revalidate shape as a cooldown
  // hit). Cleared automatically once tcgplayer_price_cents recovers to >= 99.
  if (tierRow?.low_value_excluded_at) {
    try {
      const rows = await selectCompRows(admin, id);
      const newestMs = rows.reduce((acc, r) => {
        const t = r.updated_at
          ? new Date(String(r.updated_at)).getTime()
          : 0;
        return Math.max(acc, t);
      }, 0);
      return json({
        ok: true,
        cached: true,
        lowValueExcluded: true,
        cooldownMinutes: cdMin,
        fetchedAt: newestMs ? new Date(newestMs).toISOString() : null,
        rows,
        errors: [],
      });
    } catch (e) {
      return json({ error: (e as Error).message }, 500);
    }
  }

  const rawBrowse = Number(Deno.env.get("MARKET_COMPS_BROWSE_LIMIT") ?? "10");
  const browseLimit = Math.min(
    50,
    Math.max(1, Number.isFinite(rawBrowse) ? rawBrowse : 10),
  );
  const rawMaxListings = Number(
    Deno.env.get("MARKET_COMPS_MAX_LISTINGS_PER_SEARCH") ?? "5",
  );
  const maxListingsPerSearch = Math.min(
    browseLimit,
    Math.max(1, Number.isFinite(rawMaxListings) ? rawMaxListings : 5),
  );
  // On-demand path: a user is waiting on this response. Run the 2-3 finish
  // searches concurrently with no inter-search delay — throttle protection via
  // spacing only matters for the batch crawl, and this path is cooldown-gated.
  const result = await ingestOneCardMarketComps(admin, token, card, {
    browseLimit,
    maxListingsPerSearch,
    delayMs: 0,
    recordActiveObservations: true,
    refreshTier,
    concurrentFinishes: true,
  });

  try {
    const rows = await selectCompRows(admin, id);
    const newestMs = rows.reduce((acc, r) => {
      const t = r.updated_at ? new Date(String(r.updated_at)).getTime() : 0;
      return Math.max(acc, t);
    }, 0);
    return json({
      ok: true,
      cached: false,
      cooldownMinutes: cdMin,
      fetchedAt: newestMs ? new Date(newestMs).toISOString() : new Date()
        .toISOString(),
      rows,
      searches: result.searches,
      listingsProcessed: result.listingsProcessed,
      inserts: result.inserts,
      updates: result.updates,
      errors: result.errors,
    });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
