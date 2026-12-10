/**
 * market-observed-qty-poll — observed-sales qty-delta detection.
 *
 * Since 20260928000000 this is the ONLY producer of market_observed_sales: the
 * disappearance detector was removed after a getItem sample measured 149 of 150
 * of its "sales" still live on eBay. This path infers nothing — it reads a
 * quantity off a known listing and records the decrease.
 *
 * Polls Browse getItem for hot-mover listings (selected by
 * market_observed_qty_poll_targets) and records estimatedSoldQuantity into
 * market_listing_qty_observations. When a listing's sold quantity increases
 * between polls, that delta is a REAL sale at a real price — inserted into
 * market_observed_sales with method 'qty_delta' and confidence 1.0.
 *
 * Listing identity (sold-listing-identity, 20261110000000): every 200 getItem
 * title is judged with listingMismatchReason() against the target's catalog
 * card. The reason is stored on the qty observation and on any qty_delta sale
 * — the sale is STILL recorded (flag, don't drop); summaries / the app / the
 * digest exclude flagged sales, and the target selector stops revisiting a
 * listing whose latest reading is flagged. market_listing_qty_ended is NOT
 * used for this (it means 404/410). The judged getItem title itself is stored
 * too (listing_title, 20261111000000 — sealed-unit-identity) so a later rule
 * change can re-judge stored rows without an eBay call.
 *
 * Invoked 12x/day by the market-observed-qty-poll pg_cron schedule (20261090000000).
 * Auth: x-cron-secret only. Budget: consume_browse_getitem_call (800/day cap).
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { ebayClientCredentialsToken } from "../_shared/listing/ebay_market.ts";
import {
  parseBrowseItemQty,
  qtyDeltaSaleAttribution,
  qtyPollListingMismatch,
  type QtyPollCardIdentity,
} from "../_shared/listing/browse_item_qty.ts";
import { ebayApiOrigin } from "../_shared/listing/ebay_env.ts";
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

function authOk(req: Request): boolean {
  const cron = Deno.env.get("LISTING_CRON_SECRET");
  if (!cron) return false;
  if (req.headers.get("x-cron-secret") === cron) return true;
  const auth = req.headers.get("Authorization");
  return auth?.startsWith("Bearer ") && auth.slice(7) === cron || false;
}

function batchSize(): number {
  const raw = Number(Deno.env.get("MARKET_OBSERVED_QTY_BATCH") ?? "40");
  return Math.min(150, Math.max(1, Number.isFinite(raw) ? raw : 40));
}

const INTER_CALL_DELAY_MS = 500;
const TIME_BUDGET_MS = 100_000;

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!authOk(req)) return json({ error: "Unauthorized" }, 401);

  const appId = Deno.env.get("EBAY_APP_ID") ?? Deno.env.get("EBAY_CLIENT_ID");
  const certId = Deno.env.get("EBAY_CERT_ID");
  if (!appId?.trim() || !certId?.trim()) {
    return json({ error: "Missing EBAY_APP_ID / EBAY_CERT_ID" }, 500);
  }

  const admin = serviceClient();
  const startedAt = Date.now();

  const { data: targets, error: targetsError } = await admin
    .rpc("market_observed_qty_poll_targets", { p_limit: batchSize() });
  if (targetsError) {
    return json({ ok: false, error: targetsError.message }, 500);
  }
  const items = (targets ?? []) as Array<{
    ebay_item_id: string;
    pokemon_card_image_id: string;
    card_type: string;
    price_cents: number | null;
  }>;
  if (items.length === 0) {
    return json({ ok: true, polled: 0, salesDetected: 0, reason: "no_targets" });
  }

  // Catalog identity for the batch's cards, one select. A failure here is
  // logged and the poll carries on unjudged (reason null) — identity is a
  // quality flag, never a reason to skip a reading.
  const cardsById = new Map<string, QtyPollCardIdentity>();
  const cardIds = [...new Set(items.map((t) => t.pokemon_card_image_id))];
  const { data: cardRows, error: cardsErr } = await admin
    .from("pokemon_card_images")
    .select("id, name, card_set, card_number, rarity")
    .in("id", cardIds);
  if (cardsErr) {
    console.error("[qty_poll] card identity select:", cardsErr.message);
  } else {
    for (const c of (cardRows ?? []) as Array<QtyPollCardIdentity & { id: string }>) {
      cardsById.set(c.id, c);
    }
  }

  let token: string;
  try {
    token = await ebayClientCredentialsToken(appId.trim(), certId.trim());
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, 500);
  }

  let polled = 0;
  let salesDetected = 0;
  let ended = 0;
  let flagged = 0;
  let flaggedSales = 0;
  let budgetExhausted = false;
  const errors: string[] = [];

  for (const target of items) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) break;

    const { data: budgetOk, error: budgetErr } = await admin
      .rpc("consume_browse_getitem_call", { p_n: 1 });
    if (budgetErr) {
      errors.push(`budget: ${budgetErr.message}`);
      break;
    }
    if (budgetOk === false) {
      budgetExhausted = true;
      break;
    }

    if (polled > 0) {
      await new Promise((r) => setTimeout(r, INTER_CALL_DELAY_MS));
    }

    const url = `${ebayApiOrigin()}/buy/browse/v1/item/${encodeURIComponent(target.ebay_item_id)}`;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
        },
      });
    } catch (e) {
      errors.push(`${target.ebay_item_id}: ${(e as Error).message.slice(0, 80)}`);
      continue;
    }
    polled++;

    if (res.status === 404 || res.status === 410) {
      // Listing ended. Counted but NOT recorded as a sale: getItem cannot say
      // whether it sold, expired or was cancelled. Inferring a sale from an
      // ending is exactly what 20260928000000 removed.
      //
      // It IS recorded as ended so we stop paying for it (20260930010000). A
      // 404 inserts no qty observation, so the listing's newest reading keeps
      // its old observed_at, keeps clearing the 12 h cooldown, and would be
      // re-selected every tick until it aged out of the 14-day window.
      await res.body?.cancel();
      ended++;
      const { error: endErr } = await admin
        .from("market_listing_qty_ended")
        .upsert(
          {
            ebay_item_id: target.ebay_item_id,
            ended_at: new Date().toISOString(),
            http_status: res.status,
          },
          { onConflict: "ebay_item_id" },
        );
      if (endErr) errors.push(`${target.ebay_item_id} ended: ${endErr.message}`);
      continue;
    }
    if (!res.ok) {
      const t = await res.text();
      errors.push(`${target.ebay_item_id}: http_${res.status}:${t.slice(0, 60)}`);
      continue;
    }

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      errors.push(`${target.ebay_item_id}: non_json_body`);
      continue;
    }

    const qty = parseBrowseItemQty(body);
    // Judged on EVERY 200 response (seed and revisit).
    const mismatch = qtyPollListingMismatch(qty.title, cardsById.get(target.pokemon_card_image_id));
    if (qty.soldQuantity == null) continue;

    // Previous reading for delta detection.
    const { data: prevRow } = await admin
      .from("market_listing_qty_observations")
      .select("sold_quantity, price_cents")
      .eq("ebay_item_id", target.ebay_item_id)
      .order("observed_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nowIso = new Date().toISOString();
    const { error: insErr } = await admin
      .from("market_listing_qty_observations")
      .insert({
        ebay_item_id: target.ebay_item_id,
        pokemon_card_image_id: target.pokemon_card_image_id,
        card_type: target.card_type,
        price_cents: qty.priceCents ?? target.price_cents,
        sold_quantity: qty.soldQuantity,
        available_quantity: qty.availableQuantity,
        observed_at: nowIso,
        listing_mismatch_reason: mismatch,
        // The exact title `mismatch` was judged on (20261111000000) — a later
        // rule change re-judges from it with zero eBay calls.
        listing_title: qty.title,
      });
    if (insErr) {
      errors.push(`${target.ebay_item_id} qty insert: ${insErr.message}`);
      continue;
    }
    // Counted only once the flagged reading is actually stored.
    if (mismatch) flagged++;

    const prevSold = prevRow?.sold_quantity;
    const priceCents = qty.priceCents ?? target.price_cents;
    if (prevSold != null && qty.soldQuantity > prevSold && priceCents != null) {
      // The delta spans the window since the last poll — if the listing was
      // repriced in that window, the true sale price is uncertain. Attribute
      // at the midpoint of the two poll prices with degraded confidence.
      const attribution = qtyDeltaSaleAttribution(
        prevRow?.price_cents ?? null,
        priceCents,
      );
      const { error: saleErr } = await admin
        .from("market_observed_sales")
        .insert({
          pokemon_card_image_id: target.pokemon_card_image_id,
          card_type: target.card_type,
          ebay_item_id: target.ebay_item_id,
          price_cents: attribution.priceCents,
          quantity: qty.soldQuantity - prevSold,
          method: "qty_delta",
          confidence: attribution.confidence,
          observed_at: nowIso,
          // Recorded either way; a non-null reason keeps it out of every
          // ground-truth consumer (20261110000000).
          listing_mismatch_reason: mismatch,
          listing_title: qty.title,
        });
      if (saleErr) {
        errors.push(`${target.ebay_item_id} sale insert: ${saleErr.message}`);
      } else {
        salesDetected++;
        if (mismatch) flaggedSales++;
      }
    }
  }

  return json({
    ok: true,
    targets: items.length,
    polled,
    ended,
    salesDetected,
    flagged,
    flaggedSales,
    budgetExhausted,
    durationMs: Date.now() - startedAt,
    errors: errors.slice(0, 10),
  });
});
