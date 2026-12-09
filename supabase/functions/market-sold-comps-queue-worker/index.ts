/**
 * market-sold-comps-queue-worker — THE SINGLE WRITER for market_sold_comps.
 *
 * Invoked every 10 minutes by the sold-comps-queue-worker pg_cron schedule.
 * Auth: x-cron-secret only. No user JWT path.
 *
 * Guarantees:
 *   - Postgres advisory lock prevents concurrent invocations from racing.
 *   - consume_sold_fetch_call() enforces the daily sold-fetch budget.
 *   - Dead-letter after MARKET_SOLD_COMPS_MAX_ATTEMPTS failures per item.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { ebayFindingSearchQuery } from "../_shared/listing/market_comps.ts";
import { prepareCardSoldFinishes, processSoldFinish } from "../_shared/listing/market_sold_comps_ingest_card.ts";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";
import {
  clampMaxAttempts,
  classifySoldQueueFailure,
} from "../_shared/listing/sold_queue_failure_policy.ts";
import type { MarketCardType } from "../_shared/listing/rss_market.ts";

/** Max attempts before a queue item is moved to dead letter. */
function maxAttempts(): number {
  return clampMaxAttempts(Deno.env.get("MARKET_SOLD_COMPS_MAX_ATTEMPTS"));
}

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
  const cron =
    Deno.env.get("LISTING_CRON_SECRET") ??
    Deno.env.get("MARKET_SOLD_COMPS_CRON_SECRET");
  if (!cron) return false;
  const secretHeader = req.headers.get("x-cron-secret");
  if (secretHeader === cron) return true;
  const auth = req.headers.get("Authorization");
  if (auth?.startsWith("Bearer ") && auth.slice(7) === cron) return true;
  return false;
}

function ebayAppIdOnly(): string | null {
  const appId = Deno.env.get("EBAY_APP_ID") ?? Deno.env.get("EBAY_CLIENT_ID");
  if (!appId?.trim()) return null;
  return appId.trim();
}

/**
 * Cards dequeued per run, from MARKET_SOLD_COMPS_BATCH_SIZE (default 4).
 *
 * Hard-clamped at 22 (raised from 20, 2026-09-16, for the Stage 3 throughput
 * pair: tranche 80 -> 100/hr + batch secret 18 -> 22). The worker dequeues this
 * many ONCE per run (every 10 min) with no re-dequeue loop, so the ceiling is
 * also the per-day throughput ceiling (22 x 144 ~= 3,168 cards/day). Raising it
 * further is only safe alongside the 100 s time budget in timeBudgetMs() —
 * watch market_sold_fetch_health.time_budget_hits, which must stay 0.
 */
function batchSize(): number {
  const raw = Number(Deno.env.get("MARKET_SOLD_COMPS_BATCH_SIZE") ?? "4");
  return Math.min(22, Math.max(1, Number.isFinite(raw) ? raw : 4));
}

/** Inter-call spacing. Default 3 s — bursting one IP is how the proxy gets flagged. */
function delayMs(): number {
  const raw = Number(Deno.env.get("MARKET_SOLD_COMPS_SEARCH_DELAY_MS") ?? "3000");
  return Math.max(0, Number.isFinite(raw) ? raw : 3000);
}

/** Derive refresh tier from queue priority. Hot movers + newest-release-sets use 76–99, warm 40–75, cold below 40. */
function refreshTierFromPriority(priority: number): string {
  if (priority >= 76) return "hot";
  if (priority >= 40) return "warm";
  return "cold";
}

/** Wall-clock budget per run. The Edge runtime kills the worker around ~150 s
 * (546 WORKER_LIMIT), losing partial work and stranding leases — stop
 * dequeuing well before that. Override via MARKET_SOLD_COMPS_TIME_BUDGET_MS. */
function timeBudgetMs(): number {
  const raw = Number(Deno.env.get("MARKET_SOLD_COMPS_TIME_BUDGET_MS") ?? "100000");
  return Math.min(140_000, Math.max(10_000, Number.isFinite(raw) ? raw : 100_000));
}

/**
 * Collapse a raw error string (which is prefixed with `${card.id} ${cardType}`
 * and carries a PostgREST message tail) to a stable reason code so the fetch
 * log can store a per-run reason histogram. Without this, error_count is an
 * opaque total: an operator cannot tell the benign "no data for this card" case
 * (`no_data_source` — by far the most common, a card whose observed /
 * PriceCharting / Browse legs all returned null) from a real DB-write
 * regression (`db_*`) or an unexpected crash (`exception`). NOTE: genuinely
 * transient PriceCharting/eBay outages (503/429/401) never reach errors[] at
 * all — the fetch legs swallow them to null — so an outage shows up here as a
 * spike in `no_data_source`, not a distinct code. See the header comment on
 * error_reasons in the health migration.
 */
function classifySoldError(msg: string): string {
  if (msg.includes("no_sold_data_source_available")) return "no_data_source";
  if (msg.includes(" upsert:")) return "db_upsert";
  if (msg.includes(" last_checked:")) return "db_last_checked";
  if (msg.includes("market_sold_comp_snapshots (history):")) return "db_snapshot_history";
  if (msg.includes("market_sold_comp_snapshots:")) return "db_snapshot";
  if (msg.includes("pokemon_card_market_refresh (sold):")) return "db_refresh";
  return "exception";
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
  if (!authOk(req)) {
    return json({ error: "Unauthorized" }, 401);
  }

  const appId = ebayAppIdOnly();
  if (!appId) {
    return json({ error: "Missing EBAY_APP_ID (or EBAY_CLIENT_ID)" }, 500);
  }

  const admin = serviceClient();

  // --- Single-writer claim lock (market_sold_worker_lock). ---
  // The TTL outlives the wall-clock budget so a crashed run cannot block the
  // queue past one cron tick; release is holder-guarded.
  const holder = crypto.randomUUID();
  const { data: lockData, error: lockError } = await admin
    .rpc("claim_sold_comps_worker_lock", { p_holder: holder, p_ttl_seconds: 240 });
  if (lockError) {
    // Fail closed: proceeding without the lock on an RPC error risks two
    // concurrent invocations both writing market_sold_comps, weakening the
    // single-writer invariant (CLAUDE.md #1). Skipping costs one 10-minute
    // cron tick; the next tick retries.
    console.error("claim lock rpc error:", lockError.message);
    return json({ ok: true, skipped: true, reason: "lock_rpc_error" });
  } else if (lockData === false) {
    return json({ ok: true, skipped: true, reason: "lock_held" });
  }

  try {
    return await processQueue(admin, appId);
  } finally {
    const { error: releaseError } = await admin
      .rpc("release_sold_comps_worker_lock", { p_holder: holder });
    if (releaseError) {
      console.error("release lock rpc error:", releaseError.message);
    }
  }
});

async function processQueue(
  admin: ReturnType<typeof serviceClient>,
  appId: string,
): Promise<Response> {
  const startedAt = Date.now();
  const budgetMs = timeBudgetMs();

  // --- Budget check (peek: p_n=0). ---
  const { data: hasBudget, error: budgetPeekError } = await admin
    .rpc("consume_sold_fetch_call", { p_n: 0 });
  if (budgetPeekError) {
    console.error("consume_sold_fetch_call peek error:", budgetPeekError.message);
  }
  if (hasBudget === false) {
    return json({ ok: true, processed: 0, reason: "budget_exhausted" });
  }

  // --- Dequeue work items. ---
  const { data: queueItems, error: dequeueError } = await admin
    .rpc("market_sold_dequeue", {
      p_n: batchSize(),
      p_max_per_card: 2,
    });
  if (dequeueError) {
    return json({ ok: false, error: dequeueError.message }, 500);
  }
  const items = (queueItems ?? []) as Array<{
    pokemon_card_image_id: string;
    card_type: string;
    priority: number;
    enqueued_at: string;
    lease_until: string | null;
    attempts: number;
    last_error: string | null;
  }>;

  if (items.length === 0) {
    return json({ ok: true, processed: 0, reason: "queue_empty" });
  }

  // --- Load card data for all items in one DB round-trip. ---
  const uniqueCardIds = [...new Set(items.map((i) => i.pokemon_card_image_id))];
  const { data: cardRows, error: cardError } = await admin
    .from("pokemon_card_images")
    .select(
      // retail_price_cents: MSRP baseline for the sealed sold guard (2026-07-25).
      // rarity: the PriceCharting matcher's sealed-vs-single discriminator
      // (blank number AND blank rarity = sealed; data-audit PR 8).
      // set_release_date: launch-week handling of the observed leg + dormancy
      // (price-discovery PR 5, price_discovery.ts).
      "id, name, card_set, card_number, rarity, tcgplayer_prices_by_finish, tcgplayer_price_cents, tcgplayer_product_id, retail_price_cents, set_release_date",
    )
    .in("id", uniqueCardIds);
  if (cardError) {
    return json({ ok: false, error: cardError.message }, 500);
  }
  const cardMap = new Map(
    ((cardRows ?? []) as Array<{
      id: string;
      name: string | null;
      card_set: string | null;
      card_number: string | null;
      rarity: string | null;
      tcgplayer_prices_by_finish: unknown;
      tcgplayer_price_cents: number | null;
      tcgplayer_product_id: number | string | null;
      retail_price_cents: number | null;
      set_release_date: string | null;
    }>).map((c) => [c.id, c]),
  );

  // --- Per-item processing loop. ---
  let processed = 0;
  let attempted = 0;
  let emptyResults = 0;
  let identityInsufficient = 0;
  // Items dropped because no sold source can serve the card. Counted apart from
  // `processed` on purpose: rolling a skip into the success total converts a
  // fake error into a fake success, which is how the sealed stall stayed
  // invisible for a week.
  let skipped = 0;
  let tokenBudgetExhausted = false;
  let timeBudgetExhausted = false;
  const errors: string[] = [];

  for (const item of items) {
    if (!timeBudgetExhausted && Date.now() - startedAt > budgetMs) {
      timeBudgetExhausted = true;
    }
    if (tokenBudgetExhausted || timeBudgetExhausted) {
      // Release remaining leases so items can be picked up on the next tick.
      await admin
        .from("market_sold_finish_queue")
        .update({ lease_until: null })
        .eq("pokemon_card_image_id", item.pokemon_card_image_id)
        .eq("card_type", item.card_type);
      continue;
    }

    const card = cardMap.get(item.pokemon_card_image_id);
    if (!card) {
      // Card deleted from catalog — remove from queue without dead-lettering.
      await admin
        .from("market_sold_finish_queue")
        .delete()
        .eq("pokemon_card_image_id", item.pokemon_card_image_id)
        .eq("card_type", item.card_type);
      continue;
    }

    // Consume a sold-fetch token before each API call.
    const { data: tokenOk, error: tokenError } = await admin
      .rpc("consume_sold_fetch_call", { p_n: 1 });
    if (tokenError) {
      console.error("consume_sold_fetch_call error:", tokenError.message);
    }
    if (tokenOk === false) {
      tokenBudgetExhausted = true;
      // Release this item's lease so it isn't stuck until the 5-min expiry.
      await admin
        .from("market_sold_finish_queue")
        .update({ lease_until: null })
        .eq("pokemon_card_image_id", item.pokemon_card_image_id)
        .eq("card_type", item.card_type);
      continue;
    }

    // Inter-call delay applies after every attempt, success or failure —
    // failed calls hit eBay's rate limiter the same as successful ones.
    const delay = delayMs();
    if (delay > 0 && attempted > 0) {
      await new Promise((r) => setTimeout(r, delay));
    }
    attempted++;

    // Derive the search query for dead-letter recording.
    const searchQuery =
      ebayFindingSearchQuery(card, item.card_type as MarketCardType) ?? null;

    try {
      const result = await processSoldFinish(
        admin,
        appId,
        card,
        item.card_type as MarketCardType,
        {
          recordSnapshots: true,
          refreshTier: refreshTierFromPriority(item.priority),
          pptBucket: item.priority >= 76 ? "hot_mover" : "sweep",
        },
      );

      if (result.errors.length > 0) {
        errors.push(...result.errors);
        // Treat processing errors as retryable.
        await handleItemFailure(admin, item, result.errors.join("; "), searchQuery, maxAttempts());
      } else {
        // Success: remove from queue and clear any dead-letter rows (active or
        // retired) for this card+finish. A dead-letter row means "this item's
        // most recent outcome is failure" — no longer true. Clearing also
        // re-opens sweep Part B eligibility and stops the daily requeue from
        // resurrecting a healthy item.
        await admin
          .from("market_sold_finish_queue")
          .delete()
          .eq("pokemon_card_image_id", item.pokemon_card_image_id)
          .eq("card_type", item.card_type);
        await admin
          .from("market_sold_finish_dead_letter")
          .delete()
          .eq("pokemon_card_image_id", item.pokemon_card_image_id)
          .eq("card_type", item.card_type);
        if (result.skippedReason) {
          skipped++;
          console.log("[sold_queue] skipped", JSON.stringify({
            card: item.pokemon_card_image_id,
            cardType: item.card_type,
            reason: result.skippedReason,
          }));
        } else {
          processed++;
          if (result.emptyResult) emptyResults++;
          if (result.identityInsufficient) identityInsufficient++;
        }
      }
    } catch (e) {
      const msg = (e as Error).message;
      errors.push(msg);
      await handleItemFailure(admin, item, msg, searchQuery, maxAttempts());
    }
  }

  // Per-run reason histogram so error_count is attributable, not opaque.
  const errorReasons: Record<string, number> = {};
  for (const e of errors) {
    const reason = classifySoldError(e);
    errorReasons[reason] = (errorReasons[reason] ?? 0) + 1;
  }

  // Per-run summary powering the market_sold_fetch_health view.
  const { error: logErr } = await admin.from("market_sold_fetch_log").insert({
    items_dequeued: items.length,
    processed,
    empty_results: emptyResults,
    error_count: errors.length,
    budget_exhausted: tokenBudgetExhausted,
    time_budget_exhausted: timeBudgetExhausted,
    duration_ms: Date.now() - startedAt,
    first_error: errors[0]?.slice(0, 300) ?? null,
    error_reasons: errors.length > 0 ? errorReasons : null,
  });
  if (logErr) {
    console.error("fetch log insert error:", logErr.message);
  }

  return json({
    ok: true,
    processed,
    // Named apart from the lock-skip responses' `skipped: true` above so the
    // two never read as the same field.
    skippedNoSource: skipped,
    // Browse passes refused for too few identity-passing listings (not a
    // verified empty; counted in `processed`). The durable count is
    // sold_comp_guard_rejections.reason = 'browse_identity_insufficient'.
    identityInsufficient,
    budgetExhausted: tokenBudgetExhausted,
    timeBudgetExhausted,
    itemsDequeued: items.length,
    errors,
  });
}

async function handleItemFailure(
  admin: ReturnType<typeof serviceClient>,
  item: {
    pokemon_card_image_id: string;
    card_type: string;
    priority: number;
    attempts: number;
    enqueued_at: string;
  },
  errorMsg: string,
  searchQuery: string | null,
  maxAttemptsCap: number,
): Promise<void> {
  const nowMs = Date.now();
  const decision = classifySoldQueueFailure({
    priority: item.priority,
    attempts: item.attempts,
    maxAttempts: maxAttemptsCap,
    enqueuedAtIso: item.enqueued_at,
    nowMs,
  });

  // Priority >= 76 is the "hot" tier: dashboard_hot_movers (Hot 24, ranks 1-24
  // → priority 99-76) AND the newest-release-sets enqueue
  // (market_sold_enqueue_newest_release_sets(), fixed priority 76 — a same-day
  // set release has no price delta yet so it could never earn a Hot 24 slot on
  // its own, but deserves the same freshness promise). Once attempts are
  // exhausted these park on a long plateau lease instead of short-cycling,
  // which would starve sweep items out of the small worker batch.
  //
  // The plateau EXPIRES after 72 h from enqueued_at (see
  // sold_queue_failure_policy.ts). It used to be permanent — attempts were
  // reset to maxAttempts - 1 so the next failure re-entered the same branch
  // forever — and 53 sealed products rode that loop for a week burning ~212
  // worker slots/day before anyone noticed.
  if (decision.action === "plateau") {
    const plateauLeaseUntil = new Date(nowMs + decision.leaseSeconds * 1000).toISOString();
    await admin
      .from("market_sold_finish_queue")
      .update({
        attempts: decision.resetAttemptsTo,
        last_error: errorMsg,
        lease_until: plateauLeaseUntil,
      })
      .eq("pokemon_card_image_id", item.pokemon_card_image_id)
      .eq("card_type", item.card_type);
    return;
  }

  if (decision.action === "dead_letter") {
    // Move to dead letter; the daily requeue cron resurrects it with decay
    // (1d → 3d → 7d, max 3 times) via market_sold_requeue_dead_letters().
    await admin.from("market_sold_finish_dead_letter").insert({
      pokemon_card_image_id: item.pokemon_card_image_id,
      card_type: item.card_type,
      attempts: decision.attempts,
      last_error: errorMsg,
      search_query: searchQuery,
      retry_after: new Date(nowMs + decision.leaseSeconds * 1000).toISOString(),
      original_enqueued_at: item.enqueued_at,
    });
    await admin
      .from("market_sold_finish_queue")
      .delete()
      .eq("pokemon_card_image_id", item.pokemon_card_image_id)
      .eq("card_type", item.card_type);
    // Sink the card in the background-sweep ordering: Part B orders by
    // next_sold_refresh_at asc, and a failure that leaves it unset lets the
    // same unservable card monopolize the hourly Part B tranche forever
    // (2026-07-02 dead-letter loop). Resurrection stays on the requeue
    // ladder's own schedule regardless of this timestamp.
    const sinkDays = decision.sinkRefreshDays ?? 30;
    await admin
      .from("pokemon_card_market_refresh")
      .update({
        next_sold_refresh_at: new Date(nowMs + sinkDays * 24 * 60 * 60 * 1000).toISOString(),
        updated_at: new Date(nowMs).toISOString(),
      })
      .eq("pokemon_card_image_id", item.pokemon_card_image_id);
    return;
  }

  // Retry with exponential backoff lease.
  const leaseUntil = new Date(nowMs + decision.leaseSeconds * 1000).toISOString();
  await admin
    .from("market_sold_finish_queue")
    .update({
      attempts: decision.attempts,
      last_error: errorMsg,
      lease_until: leaseUntil,
    })
    .eq("pokemon_card_image_id", item.pokemon_card_image_id)
    .eq("card_type", item.card_type);
}
