# Sold Comps Reliability Plan

**Date:** 2026-06-10
**Status:** Approved — locked in
**Goal:** Sold-price data users can trust. Every displayed number is traceable to a source, timestamped, and never silently corrupted by a failed fetch.

## Context (investigation findings, 2026-06-10)

- eBay **decommissioned the Finding API on 2025-02-05**. `findCompletedItems` returns HTTP 503 (HTML error page) from all IPs — verified from residential IP, matching Railway proxy dead letters. The "Cloudflare IP block" theory in CLAUDE.md is outdated; the endpoint is dead, with rare residual windows (last success burst: 2026-06-09 05:40 UTC).
- Marketplace Insights API (official sold-data replacement) is restricted; approval is currently very hard to get. Application will be submitted anyway (free, background).
- **Throttle-as-empty bug:** HTTP 200 + `ack=Failure` (eBay's throttle response) parses as "no sold items" → treated as success → existing average overwritten with null → card parked in 365-day dormant tier. ~5,800 cards parked 90+ days, many wrongly.
- Queue worker runs 141–153 s, frequently dies with 546 WORKER_LIMIT mid-loop.
- `try_sold_comps_advisory_lock()` is a no-op (xact-scoped lock releases when the RPC returns).
- Background sweep enqueues ~2,400–7,200 jobs/day vs worker max ~864/day. Only ~400–860 of 5,000 daily budget tokens used — throughput, not budget, is the constraint.
- Dead letters are terminal (manual psql only). Hot movers can vanish from refresh.
- Schema drift: `min_price_cents` / `max_price_cents` / `most_recent_sold_*` exist in prod `market_sold_comps` + snapshots but in no migration and no code writes them. No `raw` column exists despite CLAUDE.md runbook referencing `raw->>'source'`.
- Comp quality: queries don't exclude graded (PSA/BGS/CGC), lots, or Japanese listings; Browse fallback writes active-listing medians into the sold table unmarked.

## Strategy decisions (locked)

1. **PriceCharting API subscription (~$30/mo)** becomes the reliable catalog-wide sold-price baseline (nightly bulk).
2. **Hardened Finding-proxy path** stays as opportunistic real-eBay-sold gravy while the endpoint twitches.
3. **Browse-observation sold inference** (estimatedSoldQuantity deltas + disappearance inference) is the proprietary differentiator, built on `market_rss_active_observations`.
4. **Never overwrite good data** with empty/failed results.
5. **Fix all infra bugs** in the same effort.
6. Marketplace Insights application submitted in background; ingest built behind an adapter so it can slot in if approved.

---

## Phase 0 — Stop the bleeding (no new vendors, ship first)

**Status: SHIPPED 2026-06-10** — migrations `20260610100000` + `20260610110000` applied, worker/card-fetch/comps-ingest functions deployed, ~5,800 wrongly-dormant cards un-parked, sweep cron unscheduled, verified live (503s now surface as retryable errors).

1. **Fix throttle-as-empty** (`_shared/listing/ebay_market.ts`):
   - Parse `ack` from the Finding response. Only `ack: Success`/`Warning` with an empty `searchResult` is a true empty.
   - `ack: Failure`, error payloads, and 503/HTML bodies → throw (retryable), never "no items".
2. **No-overwrite semantics** (`market_sold_comps_ingest_card.ts`):
   - `sampleSize === 0` → do NOT upsert null over an existing average. Bump a new `last_checked_at` column on `market_sold_comps` instead.
   - Snapshots only on real value change from a successful fetch.
3. **Dormant parking fix:**
   - Stop 365-day parking on a single empty. Park only after N (default 3) consecutive *confirmed-clean* empties (tracked via a small counter column on `pokemon_card_market_refresh`).
   - Migration/ops script: un-park cards wrongly dormant (next_sold_refresh_at > 90d out whose recent snapshots were sample_size=0 during the broken period) → reset to tier-appropriate schedule.
4. **Pause the background sweep cron** (`sold-comps-background-sweep`) — it burns calls into a dead API. Re-enable in Phase 4 with new sources.
5. **Pacing defaults:** `MARKET_SOLD_COMPS_SEARCH_DELAY_MS` default 3000; batch size default 4. Goal: stay far from WORKER_LIMIT and stop bursting the proxy IP.

## Phase 1 — Worker & queue infrastructure hardening

**Status: SHIPPED 2026-06-10** — claim lock live (advisory no-op dropped), 100s wall-clock budget, Finding in-function retries dropped to 1, dead-letter resurrection cron (79 scheduled), drifted columns adopted + populated, `source` column live, `market_sold_fetch_log` + health view live. Deferred to Phase 2: separate Browse-vs-Finding budget buckets (lands with the source adapter refactor; accounting is accurate-by-construction now that Finding makes 1 call per token).

1. **Real single-writer lock:** replace the xact-scoped advisory lock with a claim table (`market_sold_worker_lock`: holder, locked_until) claimed/renewed atomically; or accept lease-only protection and make every write idempotent + guarded. Pick claim table (explicit, observable).
2. **WORKER_LIMIT fix:** wall-clock budget inside the worker (~100 s); stop dequeuing when exceeded, release unprocessed leases, return partial stats. Remove long in-function retry sleeps — the queue IS the retry mechanism (drop `findingMaxAttempts` HTTP-level retry loop to 1 attempt; let item-level backoff handle it).
3. **Dead-letter recovery:** pg_cron job re-enqueues dead letters with `retry_after` decay (1d → 3d → 7d, max 3 resurrections); ops RPC `market_sold_requeue_dead_letters()`; stop dead-lettering hot movers (they re-enqueue daily anyway — just reset attempts).
4. **Budget accounting:** consume a token per actual outbound HTTP attempt; track Browse and Finding budgets separately (Browse quota is shared with the BIN crawl + card-detail fetch).
5. **Schema reconciliation:** write migrations that formally adopt (or drop) the drifted columns (`min_price_cents`, `max_price_cents`, `most_recent_sold_price_cents`, `most_recent_sold_end_at`); populate min/max/most-recent from fetch results where the source provides them.
6. **Observability:** add `source` (enum: `finding_api`, `pricecharting`, `browse_estimate`, `observed`, `marketplace_insights`) + `last_checked_at` to `market_sold_comps`; `source` on snapshots; a `market_sold_fetch_log` (or extend cron_http_errors) for per-run success/failure/throttle counts. Ops view: fetch success rate last 24 h.

## Phase 2 — PokemonPriceTracker integration (free tier, decided 2026-06-10)

**Status: SHIPPED 2026-06-10** — key live, extractor locked to confirmed
response shape (`ebay.salesByGrade.ungraded`, dollars), verified end-to-end:
hot-mover comps writing with `source='pokemonpricetracker'`, min/max ranges,
snapshots accumulating, credits gated (16/96 used on day one).

PriceCharting's $50/mo is deferred until the product earns revenue (decision below).
PokemonPriceTracker's free tier (100 credits/day) covers hot movers and starts
accumulating sold history into `market_sold_comp_snapshots` immediately.

1. **Adapter:** `_shared/listing/pokemon_price_tracker.ts` — GET
   `https://www.pokemonpricetracker.com/api/v2/cards?tcgPlayerId=<id>&includeEbay=true`
   with `Authorization: Bearer $POKEMONPRICETRACKER_API_KEY`. Joins on
   `pokemon_card_images.tcgplayer_product_id` — no mapping table needed.
   2 credits per card (1 base + 1 eBay).
2. **Strict extractor:** ungraded/raw eBay sold price only; if the response
   shape is ambiguous the adapter REFUSES to write and logs the raw payload
   (no guessed values — reliability rule). Shape to be confirmed against one
   real call once the API key exists; eBay data is grade-keyed
   (`psa10: { avg: ... }`-style) per public docs.
3. **Budget:** `ppt_api_budget` daily counter + `consume_ppt_call()` RPC,
   default cap 96/day (free tier 100, small headroom). Worker consumes 2 per
   call before fetching.
4. **Wiring:** PPT is the fallback when the Finding proxy fails, applied only
   to the card's PRIMARY active finish — card-level data is never duplicated
   across finish rows. `source = 'pokemonpricetracker'`.
5. **Source precedence per card+finish:** real eBay sold (Finding/Insights,
   fresh) > observed sales (Phase 3) > PokemonPriceTracker > Browse
   asking-median. Stored explicitly, never blended silently.
6. **New secret:** `POKEMONPRICETRACKER_API_KEY` (Supabase secrets +
   edge-secrets.env.example). Integration deploys inert without it.

### Phase 2b — PriceCharting (deferred until revenue)

Revisit when any of: paying users exist; Marketplace Insights is denied AND
observed-sales coverage is thin; graded-card prices become a product need.
The adapter interface + source column mean this is additive, not a rework.

## Phase 3 — Proprietary sold inference (differentiator)

**Status: SHIPPED 2026-06-10** — disappearance detector found 1,355 events
from existing observation history on first run (all confidence 0.60–0.90,
74 card+finish pairs with usable summaries); qty poller live (28 hot-mover
listings baselined, 2x/day cron); fallback chain verified end-to-end with a
real `source='observed'` comp written by the queue worker (Gyarados XY60
Prerelease Holo: $471.62 avg over 3 observed sales, range $350–$600).

1. **Sold-quantity deltas:** for multi-quantity BIN listings on tracked cards, poll Browse `getItem` → record `estimatedSoldQuantity`; deltas between observations = real sold events → new table `market_observed_sales` (listing id, card id, finish, price_cents, qty, observed_at, method='qty_delta').
2. **Disappearance inference:** single-quantity listings present in `market_rss_active_observations` that vanish before natural end, priced within the card's price ring → probable-sold events (method='disappearance', confidence score).
3. **Retention:** keep derived `market_observed_sales` permanently (small); observations stay on 30-day prune.
4. **Blend:** observed sales feed `market_sold_comps` under `source='observed'` with sample size + confidence; UI labels them "observed sales".
5. Scope initially to hot movers + cards above a price floor (e.g., ≥ $5) to respect Browse quota.

## Phase 4 — Refresh scope, sized honestly

**Status: SHIPPED 2026-06-10** — sweep re-enabled, resized to servable work
only: Part A (observed-covered cards, 30-min cron, free) + Part B (PPT
tranche, hourly, primary finish only, 24 cards/day). Qty-poll targets
widened to priced (≥ $5) cards. Added during live verification: hot-mover
6-hour failure plateau (was starving sweep items), `ppt_lookup_misses`
negative cache (retry churn drained the day's 96 credits), stale pre-pause
queue backlog cleared. Verified: 8 `source='observed'` comps written by the
resized sweep within minutes.

- **Hot 24:** daily eBay-path refresh (unchanged gate), now with correct error semantics.
- **Catalog-wide:** covered by the PriceCharting nightly bulk — the background sweep no longer needs to generate eBay calls for 30k cards.
- **Background sweep:** repurpose to schedule Phase-3 observation polling for the priced subset, sized to real throughput; re-enable only then.
- **On-demand:** card-detail view continues to trigger BIN fetch (existing cooldown); optionally also a one-shot observed-sales refresh.

## Phase 5 — UI trust signals + docs

**Status: SHIPPED 2026-06-10 (UI portion)** — source badges (eBay sold /
Observed sales / PriceTracker / Asking median) with tooltips, min–max range
+ last-sale in breakdowns, staleness styling (fresh/aging/stale on
updated_at), and "last checked … no newer sales found" notes in both the
dashboard grid and card detail page via `soldCompSource.ts`. Marketplace
Insights application remains a manual to-do.

1. **UI:** source badge + "as of" timestamp + sample size on every sold figure (dashboard grid + card detail). Distinct styling for "asking median" vs sold. Stale data (> tier interval × 2) gets a muted/stale indicator rather than silently looking current.
2. **CLAUDE.md updates** (same PRs as the changes): Finding API status, new tables/functions/crons/secrets, corrected runbook (remove `raw->>'source'`), source-precedence rules.
3. **Tests:** Finding response parsing (ack=Failure, 503 HTML, clean empty), no-overwrite semantics, dormant counter, adapter precedence, PriceCharting row mapping.
4. **Submit Marketplace Insights application** (manual, background).

## Sequencing

Phase 0 → 1 are pure fixes, no new dependencies — ship immediately, in order.
Phase 2 starts as soon as the PriceCharting subscription exists (mapping work can begin against their free lookup while waiting).
Phase 3 follows 2 (uses the same source/labeling plumbing).
Phase 4–5 land incrementally with 2–3.
