import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import { ebayClientCredentialsToken } from "../_shared/listing/ebay_market.ts";
import { ebayApiOrigin } from "../_shared/listing/ebay_env.ts";
import { parseBrowseItemQty } from "../_shared/listing/browse_item_qty.ts";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

/**
 * market-listing-mark-sold — the "Mark sold" action on a deal card.
 *
 * A signed-in user asserts that an active BIN listing (surfaced by
 * market_deal_finder) has sold. We corroborate with a Browse getItem call:
 * a 404/410 or an available quantity of 0 means the listing is gone. Only
 * then do we write anything — the immediate optimistic "SOLD" the user sees is
 * client-side; the DB reflects it only once eBay confirms the listing ended.
 *
 * When confirmed we:
 *   1. record the listing ended  -> market_listing_qty_ended (drops it off the
 *      deal finder — see the not-exists clause added in 20261008000000), and
 *   2. record the BIN price as a real sale -> market_observed_sales with method
 *      'user_confirmed', then market_sold_force_enqueue() so the sold-comps
 *      queue worker — the ONLY writer of market_sold_comps (invariant #1) —
 *      folds it into the comp on its next pass.
 *
 * Auth: a real user JWT only (anon 401). Rate limited per user via
 * consume_card_fetch_call — the same limiter market-comps-card-fetch uses,
 * because both actions spend the shared eBay Browse credential and the point is
 * to bound per-user burst against that credential. getItem cannot verify a
 * *sale* (only that a listing ended); pairing it with a human's deliberate
 * click is a far better signal than the automated disappearance inference
 * removed in 20260928000000, and unlike that inference this never writes a comp
 * directly.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

/** Resolves a real signed-in user id, or null. No cron path — this is a
 *  user-only action. */
async function resolveUserId(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const supabaseUser = createClient(url, anon, {
    global: { headers: { Authorization: auth } },
  });
  const { data: { user }, error } = await supabaseUser.auth.getUser();
  if (error || !user) return null;
  return user.id;
}

function markSoldRateLimit(): { windowMinutes: number; limit: number } {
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

type MarkSoldBody = {
  pokemon_card_image_id?: string;
  card_type?: string;
  ebay_item_id?: string;
  bin_price_cents?: number;
};

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const userId = await resolveUserId(req);
  if (!userId) return json({ error: "Unauthorized" }, 401);

  let body: MarkSoldBody = {};
  try {
    const t = await req.text();
    if (t) body = JSON.parse(t) as MarkSoldBody;
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const cardId =
    typeof body.pokemon_card_image_id === "string" ? body.pokemon_card_image_id.trim() : "";
  const cardType = typeof body.card_type === "string" ? body.card_type.trim() : "";
  const ebayItemId = typeof body.ebay_item_id === "string" ? body.ebay_item_id.trim() : "";
  const binPriceCents =
    typeof body.bin_price_cents === "number" && Number.isFinite(body.bin_price_cents)
      ? Math.round(body.bin_price_cents)
      : null;

  if (!cardId) return json({ error: "Missing pokemon_card_image_id" }, 400);
  if (!cardType) return json({ error: "Missing card_type" }, 400);
  if (!ebayItemId) return json({ error: "Missing ebay_item_id" }, 400);
  if (binPriceCents == null || binPriceCents <= 0) {
    return json({ error: "Missing or invalid bin_price_cents" }, 400);
  }

  const admin = serviceClient();

  // Per-user throttle on the shared eBay Browse credential (same limiter as
  // market-comps-card-fetch — see the header note).
  const rate = markSoldRateLimit();
  const { data: allowed, error: throttleErr } = await admin.rpc("consume_card_fetch_call", {
    p_user_id: userId,
    p_window_minutes: rate.windowMinutes,
    p_limit: rate.limit,
  });
  if (throttleErr) return json({ error: throttleErr.message }, 500);
  if (!allowed) {
    return json({ error: "Too many requests — please slow down and try again shortly." }, 429);
  }

  const creds = ebayAppCredentials();
  if (!creds) {
    return json({ error: "Missing EBAY_APP_ID and EBAY_CERT_ID (or EBAY_CLIENT_SECRET)" }, 500);
  }

  let token: string;
  try {
    token = await ebayClientCredentialsToken(creds.appId, creds.certId);
  } catch (e) {
    return json({ error: (e as Error).message }, 502);
  }

  // getItem: the corroboration. Gone (404/410) or available_qty 0 => ended.
  const url = `${ebayApiOrigin()}/buy/browse/v1/item/${encodeURIComponent(ebayItemId)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" },
    });
  } catch (e) {
    return json({ error: `eBay getItem failed: ${(e as Error).message.slice(0, 120)}` }, 502);
  }

  let ended = false;
  let httpStatus = res.status;
  let availableQuantity: number | null = null;

  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel();
    ended = true;
  } else if (res.ok) {
    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      return json({ error: "eBay getItem returned a non-JSON body" }, 502);
    }
    const qty = parseBrowseItemQty(payload);
    availableQuantity = qty.availableQuantity;
    // Still purchasable => we cannot corroborate the sale. availableQuantity of
    // exactly 0 is "gone"; null (eBay omitted it) is treated as still-live —
    // we only write on positive evidence the listing ended.
    ended = qty.availableQuantity === 0;
  } else {
    const t = await res.text();
    return json(
      { error: `eBay getItem http_${res.status}: ${t.slice(0, 120)}` },
      502,
    );
  }

  if (!ended) {
    // Could not verify. The client keeps its optimistic "you marked this sold"
    // state (session-only) but shows the "still listed — couldn't verify" note.
    return json({ ok: true, verified: false, sold: false, availableQuantity });
  }

  // --- Confirmed ended: record it. ---
  const nowIso = new Date().toISOString();

  const { error: endErr } = await admin
    .from("market_listing_qty_ended")
    .upsert(
      { ebay_item_id: ebayItemId, ended_at: nowIso, http_status: httpStatus },
      { onConflict: "ebay_item_id" },
    );
  if (endErr) return json({ error: `record ended: ${endErr.message}` }, 500);

  // Record the sale at the BIN price. The partial unique index
  // (uq_market_observed_sales_user_confirmed) makes a second click a no-op —
  // treat the 23505 as "already recorded", still a confirmed sale.
  let alreadyRecorded = false;
  const { error: saleErr } = await admin.from("market_observed_sales").insert({
    pokemon_card_image_id: cardId,
    card_type: cardType,
    ebay_item_id: ebayItemId,
    price_cents: binPriceCents,
    quantity: 1,
    method: "user_confirmed",
    confidence: 0.97,
    observed_at: nowIso,
  });
  if (saleErr) {
    if (saleErr.code === "23505") {
      alreadyRecorded = true;
    } else {
      return json({ error: `record sale: ${saleErr.message}` }, 500);
    }
  }

  // Route the new sale into the comp through the single writer. force_enqueue is
  // service_role-only; the worker aggregates on its next pass. Not fatal if it
  // fails — the sale event is already persisted and the next crawl re-enqueues.
  if (!alreadyRecorded) {
    const { error: enqErr } = await admin.rpc("market_sold_force_enqueue", {
      p_card_id: cardId,
      p_card_type: cardType,
    });
    if (enqErr) {
      console.error("mark-sold force_enqueue:", enqErr.message);
    }
  }

  return json({ ok: true, verified: true, sold: true, alreadyRecorded, httpStatus });
});
