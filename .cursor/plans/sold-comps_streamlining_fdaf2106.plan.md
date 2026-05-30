---
name: sold-comps streamlining
overview: Phased rollout that removes on-demand sold-comp eBay calls from the card detail page, consolidates all writes behind a single pg_cron-driven queue worker, and uses `dashboard_hot_movers` membership as the sole signal that drives sold-comp refresh timing (daily cadence, rank as queue priority). All GitHub Actions schedules are retired in favor of pg_cron.
todos:
  - id: phase-0
    content: "Phase 0: remove debug fetch (D8); add Finding retry/backoff; add ebay_finding_budget table + consume_finding_call SQL function"
    status: pending
  - id: phase-1
    content: "Phase 1 (read-only frontend): delete fetchSoldComps + Refresh button + per-mount hot-refresh trigger; add per-card realtime subscription on CardDetailPage; B5 realtime delta merge with rAF debounce on dashboard; D8 debug fetch removed"
    status: pending
  - id: phase-2
    content: "Phase 2 (single-writer queue gated by dashboard_hot_movers): market_sold_finish_queue table; tcgplayer_active_finishes SQL function + one-time finish-sync trigger; market_sold_enqueue (refuses non-hot-movers + 24h window check + lease preservation) + market_sold_enqueue_due (iterates hot_movers, rank→priority) + market_sold_dequeue; market-sold-comps-queue-worker (SINGLE WRITER, advisory lock) using consume_finding_call; refactor ingest helper into prepareCardSoldFinishes + processSoldFinish; DELETE market-sold-comps-card-fetch + market-sold-comps-hot-refresh + market-sold-comps-ingest edge functions; CLI escape hatch; market_sold_finish_dead_letter table"
    status: pending
  - id: phase-3
    content: "Phase 3 (pg_cron migration + TCGplayer failure tracking, retire ALL GH Actions): pg_cron + pg_net + Vault (cron secret + edge URL) + private.cron_post helper; cron_http_errors table; schedules: sold-comps-queue-worker (1m), sold-comps-enqueue-due (30m), tcgcsv-catalog-ingest (20:20), tcgcsv-catalog-retry-failed (21/23/01/03/05 UTC, mandatory ingest_running gate), market-comps-weekly-ingest; new market-comps-scheduled-ingest + tcgcsv-catalog-retry-failed orchestrators; tcgcsv_ingest_failed_groups + tcgcsv_group_last_success_date schema + targetGroupIds in pokemon-card-images-ingest + mandatory same-day skip + per-day retry attempts cap; cron_recent_failures view + cron_http_errors admin UI; delete .github/workflows/*.yml; update docs"
    status: pending
  - id: phase-4
    content: "Phase 4: D6 hover/focus prefetch (pure DB read only — no Edge, no enqueue) with debounce + concurrency cap"
    status: pending
  - id: phase-5
    content: "Phase 5: B4 snapshot-only-on-change while updated_at always bumps; update rule doc"
    status: pending
  - id: phase-6
    content: "Phase 6 (gated): B6+D3 pokemon_card_sold_summary table + card_detail_bundle RPC"
    status: pending
isProject: false
---

# Sold comps streamlining — phased plan

## Goals

- **Card detail page never triggers eBay calls.** It reads sold comps directly from `market_sold_comps`; values update live via realtime when the single writer pushes new rows. No buttons.
- **One writer for sold comp data.** The pg_cron-driven `market-sold-comps-queue-worker` is the only path that calls eBay Finding and writes to `market_sold_comps` / `market_sold_comp_snapshots` / `pokemon_card_market_refresh`. All other sold-comp write paths are deleted.
- **`dashboard_hot_movers` is the single signal that drives sold-comp refresh timing.** A card in the top-24 hot movers refreshes once per day. A card not in the top-24 is **never** auto-refreshed for sold comps. `pokemon_card_market_refresh.refresh_tier` and `recompute_pokemon_market_tiers` are no longer consulted for sold comps (they remain in service of the BIN/active comps path, which is out of scope for this plan).
- **Rank is the queue priority signal**, not a cadence multiplier. Rank 1 drains before rank 24 when the queue worker dequeues, but every hot mover refreshes at the same daily cadence.
- **No same-day duplicate refresh per card.** Enqueue refuses a card whose `last_sold_ingest_at` is within the last 24 h.
- **TCGPlayer is the authoritative finish scope for all cards.** `market_sold_comps` must never hold a finish that TCGPlayer does not recognize. When TCGPlayer data first arrives for a card, excluded finishes are deleted immediately via a DB trigger — for all cards including non-hot-movers. This is a one-time, write-once operation per card; finish sets are immutable after the initial sync.
- **TCGplayer fetched once per day.** The 20:20 UTC tcgcsv ingest is the only path that fetches TCGplayer data. Successful groups are never re-fetched the same day. If a group fails, **only that specific group is retried** — never the whole catalog and never already-successful groups.
- **Cut redundant DB round-trips on the dashboard.** Realtime delta merge instead of full re-selects.

## Item map (suggestions to deliverables)

- **Kept and central:** B5 (delta merge), B7 (per-finish queue + token bucket — Phase 2 core), B1 (pg_cron drives everything), B4 (snapshot only on change while bumping `updated_at`), per-card realtime on detail page, D6 (hover prefetch — DB-only), D8 (debug `fetch` cleanup).
- **Simplified:** B8 (tier-aware staleness) collapses to "in `dashboard_hot_movers` or not" — no multi-tier interval logic for sold comps.
- **Dropped:** B3 (SWR card-fetch — endpoint deleted), D1 + D7 (skip-when-fresh / manual CTA — detail page is read-only), D4 (CDN cache — no endpoint to cache), D5 (parallel mount Edge fetch — sold has no Edge fetch), B2 (batch reads in hot-refresh — hot-refresh edge function is deleted).
- **Gated:** B6 + D3 (denormalized `pokemon_card_sold_summary` + `card_detail_bundle` RPC) — only if measured DB latency demands it.
- **BIN comps:** intentionally out of scope. A companion plan ([bin-comps-streamlining](#)) will apply the same architecture (queue, single writer, read-only frontend) to the BIN path.

## Mermaid: target architecture after Phase 3 (single writer, hot-mover-gated)

```mermaid
flowchart LR
  subgraph cron [pg_cron schedules]
    tickWorker["every 1m<br/>sold-comps-queue-worker"]
    tickEnqueue["every 30m<br/>sold-comps-enqueue-due"]
    nightlyTcg["20:20 UTC<br/>tcgcsv-catalog-ingest"]
    retryTcg["21/23/01/03/05 UTC<br/>tcgcsv-catalog-retry-failed"]
    weeklyBin["Sun 03:00 UTC<br/>market-comps-weekly-ingest"]
  end
  subgraph edge [Edge functions]
    soldWorker[market-sold-comps-queue-worker<br/>SINGLE WRITER + advisory lock]
    binIngest[market-comps-ingest]
    binOrch[market-comps-scheduled-ingest]
    tcgOrch[tcgcsv-catalog-scheduled-ingest]
    tcgIngest[pokemon-card-images-ingest]
    tcgRetry[tcgcsv-catalog-retry-failed]
  end
  subgraph db [Postgres]
    queue[(market_sold_finish_queue)]
    deadLetter[(market_sold_finish_dead_letter)]
    hotMovers[(dashboard_hot_movers<br/>top-24 + rank)]
    refresh[(pokemon_card_market_refresh<br/>last_sold_ingest_at)]
    sold[(market_sold_comps)]
    snap[(market_sold_comp_snapshots)]
    budget[(ebay_finding_budget<br/>token bucket)]
    httpErrors[(cron_http_errors)]
    tcgFailed[(tcgcsv_ingest_failed_groups)]
    tcgSuccess[(tcgcsv_group_last_success_date)]
    tcgPrices[(pokemon_card_images + tcgplayer_price_snapshots)]
  end
  subgraph fe [Frontend - read only for sold]
    dash[PokemonDashboard]
    detail[CardDetailPage]
  end
  hotMovers -- "rank → priority" --> tickEnqueue
  refresh -- "24h window check" --> tickEnqueue
  tickEnqueue -- "due hot movers only" --> queue
  tickWorker --> soldWorker
  soldWorker -- "advisory lock: skip if held" --> soldWorker
  soldWorker -- dequeue with per-card cap --> queue
  soldWorker -- consume token --> budget
  soldWorker -- "ONLY writer" --> sold & snap & refresh
  soldWorker -- "on exhausted retries" --> deadLetter
  soldWorker -- "on non-OK response" --> httpErrors
  nightlyTcg --> tcgOrch --> tcgIngest
  tcgIngest -- "success" --> tcgPrices
  tcgIngest -- "success" --> tcgSuccess
  tcgIngest -- "success removes / failure inserts" --> tcgFailed
  retryTcg -- "gate: ingest_running=false" --> tcgRetry -- "targetGroupIds = failed today" --> tcgIngest
  weeklyBin --> binOrch --> binIngest
  tcgPrices -- "trigger: first tcgplayer data" --> sold
  detail -- "DB read on mount only" --> sold
  dash -- "DB read" --> sold
  sold -- realtime delta --> dash
  sold -- realtime delta --> detail
```



## Phase 0 — No-regret cleanups + instrumentation

Preconditions for the rest. Tiny diffs, immediate value, unblocks SWR work.

- Remove the debug telemetry `fetch("http://127.0.0.1:7778/...")` in [listing-admin/src/CardDetailPage.tsx](listing-admin/src/CardDetailPage.tsx) `fetchSoldComps` (lines ~460-488, marked `// #region agent log`). Confirms the `TODO(verify)` from the rule. (D8)
- Add Finding API retry/backoff in `fetchSoldCompsAverageCents` in [supabase/functions/_shared/listing/ebay_market.ts](supabase/functions/_shared/listing/ebay_market.ts) — exponential backoff on HTTP non-2xx and on `findCompletedItemsResponse[0].ack !== "Success"`. Cap attempts via `MARKET_SOLD_COMPS_FINDING_MAX_RETRIES` (default 2). Mirrors `searchBrowseBinListings`.
- Add `public.ebay_finding_budget` (one row per UTC date, `calls int`, `last_reset_at timestamptz`). Wrap `fetchSoldCompsAverageCents` in a `budget.consume_finding_call(p_n int)` SQL function returning `false` when over `EBAY_FINDING_DAILY_CAP` (default 5000). Resolves the `TODO(verify)` on Finding quota by making the cap a configurable secret.

## Phase 1 — Frontend becomes read-only for sold comps

Deliverables:

- In [listing-admin/src/CardDetailPage.tsx](listing-admin/src/CardDetailPage.tsx):
  - Delete the `fetchSoldComps` callback entirely (current lines ~424-505).
  - Delete the `useEffect` that fires it on mount (current line ~518-521).
  - **Delete the "Refresh sold comps" button** and all related UI state (`soldBusy`, `soldManualBusy`, `soldFetchedMeta`, `soldCachedNotice`, `soldError`, the spinner overlay, the cooldown notice). No replacement button — not a force-refresh, not an enqueue-on-click, not an admin escape hatch. The sold section is **display-only**.
  - Delete the `card-detail-bin-header` "Refresh" element for the sold section (current lines ~628-643) so the section header has no action affordance — just the heading and the descriptive `<p>`.
  - What remains for the sold section: the existing `<table className="market-pricing-table card-detail-market-table">` populated from `loadCardAndSold`, plus the realtime subscription added below.
  - Add a per-card realtime subscription: `supabase.channel("market_sold_comps:" + cardId).on("postgres_changes", { table: "market_sold_comps", filter: \`pokemon_card_image_id=eq.${cardId}\` }, ...)`— merge the row into `soldByFinish`. This is now the only way the detail page sees fresh values.
  - Timestamp display (required, visible at all times for every finish row):
    - Per-row inline metadata stays as today: `(n={sample_size}, {formatRelativeAgo(soldRow.updated_at)})` — already implemented at current lines ~707-715. Confirm it remains after the cleanup.
    - The section-level "Sold as of …" line (current lines ~727-739) keeps the absolute timestamp behavior but sources from the freshest `market_sold_comps.updated_at` across all finishes for this card (no longer from `soldFetchedMeta.fetchedAt` which goes away with `fetchSoldComps`). Wrap in a `<time dateTime={iso} title={iso}>` so the hover-tooltip shows the exact ISO timestamp.
    - When there are no sold rows for any finish, show `"No sold comp data yet"` instead of an asof line.
  - Optional subtle "just updated" highlight on the row that just changed via realtime (purely visual — no action, no button).
- In [listing-admin/src/PokemonDashboard.tsx](listing-admin/src/PokemonDashboard.tsx):
  - B5: In the `market_sold_comps_changes` channel (current lines ~638-654), replace `fetchSoldMarketCompsForIds(allVisibleIds)` with a delta merge using `payload.new`. Fall back to a single-id select if `payload.new` is missing required columns (RLS edge case). Debounce merges with `requestAnimationFrame` to coalesce cron bursts.
  - Remove the per-mount `market-sold-comps-hot-refresh` trigger (current lines ~536-564) and the `hotSoldRefreshSentRef` (current lines ~297, ~540-541). The dashboard never triggers eBay calls.
- D8: Remove the debug `fetch("http://127.0.0.1:7778/...")` block in `CardDetailPage.tsx` (was inside `fetchSoldComps`; deleted with that callback).

Net effect: opening the dashboard or the card detail page issues zero Edge invocations for sold comps. The user can read values + see exactly when each value was last fetched, but cannot trigger any action that touches eBay.

## Phase 2 — Single-writer queue gated by `dashboard_hot_movers`

This phase establishes the queue worker as the **only** edge function that writes sold comp data, and gates all enqueues by `dashboard_hot_movers` membership at a uniform 24-hour cadence.

### Refresh policy

- A card is in `dashboard_hot_movers` (rank 1-24) OR it isn't.
- Hot mover: enqueue every (card, active_finish) pair once per 24 h.
- Not a hot mover: never auto-enqueued. Sold comp rows for non-hot-movers stay at their last value (possibly empty).
- Rank determines queue priority — rank 1 is dequeued before rank 24, but cadence is uniform.

### Finish scope: TCGPlayer as source of truth

TCGPlayer data is the authoritative source for which finishes a card supports. `market_sold_comps` must never hold a finish that TCGPlayer does not recognize.

#### `public.tcgplayer_active_finishes(p_card_id uuid) returns setof public.market_rss_card_type`

New SQL function that mirrors the TypeScript `tcgplayerActiveFinishes()` logic:

- Reads `tcgplayer_prices_by_finish` JSONB from `pokemon_card_images` for the given card.
- Checks key variants per finish: `Normal → ["Normal","normal"]`, `Holo → ["Holofoil","Holo","holofoil"]`, `Reverse Holo → ["Reverse Holofoil","Reverse Holo","reverse holofoil"]`.
- A finish is active if any of its key variants has any of `market_cents`, `low_cents`, `high_cents`, or `direct_cents` present and non-null. Also counts `tcgplayer_price_cents` as a legacy Normal signal.
- **Drops Normal** when Normal and Holo share the same primary cents (`market_cents ?? low_cents ?? direct_cents`).
- Returns the active finish set. Falls back to the full three-finish set when `tcgplayer_prices_by_finish` is NULL (TCGPlayer data not yet arrived — do not delete anything).
- Must stay in sync with `_shared/listing/tcg_finish_scope.ts` and `listing-admin/src/tcgFinishScope.ts`. All three implementations are tested; the SQL version is tested via Node integration tests (see Tests section).

#### Finish-sync trigger on `pokemon_card_images`

New trigger `trg_sync_market_sold_comps_finishes` on `AFTER UPDATE OF tcgplayer_prices_by_finish ON pokemon_card_images`:

- **Fires only when** `OLD.tcgplayer_prices_by_finish IS NULL AND NEW.tcgplayer_prices_by_finish IS NOT NULL` — i.e., the first time TCGPlayer data arrives for a card. This is a **one-time, write-once operation** per card. Finish sets are immutable after the initial sync; the trigger does not re-fire on subsequent TCGPlayer updates.
- Calls `public.tcgplayer_active_finishes(NEW.id)` to compute the active finish set.
- Deletes rows from `market_sold_comps` where `pokemon_card_image_id = NEW.id AND card_type NOT IN (active finish set)`.
- Applies to all cards — hot movers and non-hot-movers alike — so the DB stays clean immediately when TCGPlayer data lands, regardless of queue processing status.
- The worker's `prepareCardSoldFinishes` call continues as belt-and-suspenders at process time.

### New tables

- `public.market_sold_finish_queue (pokemon_card_image_id uuid, card_type public.market_rss_card_type, priority int not null default 50, enqueued_at timestamptz not null default now(), lease_until timestamptz, attempts int not null default 0, last_error text, primary key (pokemon_card_image_id, card_type))`. Index on `(priority desc, enqueued_at asc) where lease_until is null or lease_until < now()`.
- `public.ebay_finding_budget (day_utc date primary key, calls_used int not null default 0, daily_cap int not null, refill_per_minute int not null, tokens_available int not null, last_refill_at timestamptz not null default now())`. One row per UTC day; the in-day token bucket is updated atomically.
- `public.market_sold_finish_dead_letter (id uuid primary key default gen_random_uuid(), pokemon_card_image_id uuid not null, card_type public.market_rss_card_type not null, attempts int not null, last_error text, search_query text, retry_after timestamptz, original_enqueued_at timestamptz not null, failed_at timestamptz not null default now())`. Append-only; populated when a queue row exhausts all retry attempts. Ops-visible via admin UI. `retry_after` supports future manual re-enqueue. **TODO (future Phase 2 BIN plan):** automate daily dead letter retry sweep — scan rows where `retry_after <= now()`, re-enqueue via `market_sold_force_enqueue`, clear `retry_after`.

### New SQL functions

- `public.consume_finding_call(p_n int default 1) returns boolean`:
  - Lazily refills the token bucket based on `now() - last_refill_at` before any check.
  - When `p_n = 0`: triggers refill, returns `true` if any tokens are available (peek without consuming). The worker uses this to confirm budget exists before dequeuing.
  - When `p_n > 0`: atomically subtracts `p_n` tokens; returns `false` if not enough budget or `calls_used + p_n > daily_cap`.
- `public.market_sold_enqueue(p_card_id uuid, p_card_type public.market_rss_card_type, p_priority int default 50) returns void`:
  - **Refuses to enqueue** if the card is not present in `dashboard_hot_movers`.
  - **Refuses to enqueue** if `pokemon_card_market_refresh.last_sold_ingest_at > now() - interval '1 day'`.
  - Upserts on `(pokemon_card_image_id, card_type)` with `priority = greatest(existing, p_priority)`.
  - **Lease preservation:** `ON CONFLICT ... DO UPDATE SET priority = greatest(...) WHERE lease_until IS NULL OR lease_until < now()`. When a row has an active lease, only `priority` is updated; `lease_until` is left untouched. This prevents `enqueue_due` from breaking mid-flight worker leases.
- `public.market_sold_enqueue_due() returns int`:
  - `SELECT pokemon_card_image_id, rank FROM dashboard_hot_movers ORDER BY rank ASC;`
  - For each, derive active finishes by calling `public.tcgplayer_active_finishes(card_id)`.
  - Skip if `pokemon_card_market_refresh.last_sold_ingest_at IS NOT NULL AND now() - last_sold_ingest_at < interval '1 day'`.
  - Call `market_sold_enqueue(card_id, finish, p_priority = 100 - rank)` so rank 1 ends up at priority 99 and rank 24 at priority 76.
  - Returns the number of new queue rows added.
- `public.market_sold_dequeue(p_n int, p_max_per_card int default 2) returns setof public.market_sold_finish_queue`:
  - Selects up to `p_n` due rows (where `lease_until IS NULL` or `lease_until < now()`), ordered by `priority desc, enqueued_at asc`.
  - Applies `p_max_per_card` cap — at most 2 finishes per card per dequeue call to avoid starving lower-priority cards.
  - Marks selected rows with `lease_until = now() + interval '5 minutes'`.

### New edge function `market-sold-comps-queue-worker` (the SINGLE writer)

- Auth: `x-cron-secret` only. No user JWT path; this is purely cron-driven.
- **Advisory lock:** At the start of each invocation, attempt `SELECT pg_try_advisory_xact_lock(<fixed_lock_id>)`. If the lock is already held (another invocation is running), **return 200 immediately** with `{ ok: true, skipped: true, reason: 'lock_held' }`. This enforces strict single-active-invocation, prevents token budget races, and avoids redundant DB fetches when pg_cron ticks overlap a slow run.
- Per invocation:
  1. Acquire advisory lock (see above).
  2. Check `consume_finding_call(0)` — if false (no budget), return `{ ok: true, processed: 0, reason: 'budget_exhausted' }`.
  3. Calls `market_sold_dequeue(p_n = MARKET_SOLD_COMPS_BATCH_SIZE, p_max_per_card = 2)` to get work items.
  4. If queue is empty, return early `{ ok: true, processed: 0, reason: 'queue_empty' }`.
  5. For each (card, finish) pair: `consume_finding_call(1)` — if false, clear `lease_until` on remaining items and stop.
  6. For each accepted item, call `fetchSoldCompsAverageCents` (with Phase 0 retry/backoff), then upsert `market_sold_comps`, conditionally insert into `market_sold_comp_snapshots` (Phase 5 B4 logic), and update `pokemon_card_market_refresh.last_sold_ingest_at = now()` and `next_sold_refresh_at = now() + interval '1 day'`.
  7. On success, `delete from market_sold_finish_queue where (pokemon_card_image_id, card_type) = (...)`. On failure, increment `attempts`, set `lease_until = now() + exponential_backoff(attempts)` capped at `interval '1 day'`. After `MARKET_SOLD_COMPS_MAX_ATTEMPTS` (default 5) failures, delete the queue row and insert into `market_sold_finish_dead_letter`.
  8. On any non-OK response from this function, write a row to `cron_http_errors` (see Phase 3).
- Refactor [supabase/functions/_shared/listing/market_sold_comps_ingest_card.ts](supabase/functions/_shared/listing/market_sold_comps_ingest_card.ts) `ingestOneCardSoldComps`:
  - Split into `prepareCardSoldFinishes(card)` (existing finish derivation + cleanup of excluded finishes — runs in the enqueue path) and `processSoldFinish(card, finish)` (the per-finish Finding call + upsert + refresh row update — called by the worker).
  - This split makes the worker's per-finish loop trivial and keeps a single, shared write code path.

### Edge functions deleted in this phase

These all currently write to `market_sold_comps` and create overlap with the queue worker. They're removed:

- [supabase/functions/market-sold-comps-card-fetch/index.ts](supabase/functions/market-sold-comps-card-fetch/index.ts) — no on-demand path exists anymore.
- [supabase/functions/market-sold-comps-hot-refresh/index.ts](supabase/functions/market-sold-comps-hot-refresh/index.ts) — replaced by `market_sold_enqueue_due` + the queue worker.
- [supabase/functions/market-sold-comps-ingest/index.ts](supabase/functions/market-sold-comps-ingest/index.ts) — its "iterate stalest cards" job is now done by `market_sold_enqueue_due` (SQL) on a frequent schedule.
- The `market-sold-comps-scheduled-ingest` orchestrator proposed in earlier plan revisions is **not built**.
- Drop the `[functions.market-sold-comps-card-fetch]`, `[functions.market-sold-comps-hot-refresh]`, and `[functions.market-sold-comps-ingest]` blocks from [supabase/config.toml](supabase/config.toml) (lines 375-382).
- Drop the corresponding CLI entry points in [listing-pipeline/cli/run-market-sold-comps-ingest.ts](listing-pipeline/cli/run-market-sold-comps-ingest.ts) (or rewrite as a thin caller of `select market_sold_enqueue_due()` for operator backfill).

### CLI / operator escape hatch

- Add CLI `listing-pipeline/cli/enqueue-due-sold-comps.ts` that calls `select market_sold_enqueue_due()` on the database directly. Useful for forcing a re-evaluation immediately after a tcgcsv catalog ingest repopulates `dashboard_hot_movers`.
- Add a separate **privileged** SQL helper `public.market_sold_force_enqueue(p_card_id uuid, p_card_type public.market_rss_card_type)` that bypasses both the hot-mover check and the 24-hour window check. Grant `EXECUTE` only to the `service_role`. This is the documented mechanism for one-off operator backfills of non-hot-movers; it is not callable from the React app and not surfaced in any CLI by default (operators invoke it via `psql` only).

## Phase 3 — pg_cron migration (retire ALL GitHub Actions schedules)

Per project decision: move all scheduling into Postgres/Supabase. **No `.github/workflows/*.yml` schedules remain after this phase.** All recurring work runs in `pg_cron`; all triggered work runs in edge functions.

### Extensions and shared infrastructure

Migration `supabase/migrations/<ts>_pg_cron_setup.sql`:

- `create extension if not exists pg_cron;`
- `create extension if not exists pg_net;`
- Two secrets stored in Supabase Vault:
  - `listing_cron_secret` — the shared secret validated by every edge function's `authOk` check.
  - `supabase_functions_base_url` — the project's edge function base URL (e.g. `https://<ref>.supabase.co/functions/v1`). Environment-specific; set independently per project (local dev, staging, production).
- Helper `private.cron_post(p_url_path text, p_body jsonb default '{}'::jsonb)`:
  - Reads both Vault secrets.
  - Constructs the full URL as `base_url || p_url_path`.
  - Issues `net.http_post(url := full_url, headers := jsonb_build_object('content-type','application/json','x-cron-secret', secret), body := p_body)`.
  - Returns the `request_id` for traceability.
  - **Checks `net._http_response` for the previous tick's request:** before issuing the new call, queries for any recent failed responses (status >= 400 or timed out) for the same URL and inserts a row into `cron_http_errors` if found. This makes edge function HTTP failures visible in the admin UI.
- Single source of truth: every schedule below calls `private.cron_post(...)` (or a pure-SQL helper); no schedule embeds secrets or URLs directly.
- Verify both extensions before merging: Studio → Database → Extensions.

### `cron_http_errors` table

New table in `supabase/migrations/<ts>_pg_cron_setup.sql`:

```sql
create table public.cron_http_errors (
  id          uuid primary key default gen_random_uuid(),
  job_name    text not null,
  request_id  bigint,
  url         text,
  status_code int,
  response    text,
  detected_at timestamptz not null default now()
);
```

- Populated by `private.cron_post` on the subsequent tick when it detects a prior failed response in `net._http_response`.
- Also written directly by edge functions on non-OK internal errors (e.g. the queue worker step 8).
- Visible in the admin UI alongside `cron_recent_failures`.

### Schedules installed

1. **Sold comps queue worker** (Phase 2, new):
  - `select cron.schedule('sold-comps-queue-worker', '* * * * *', $$ select private.cron_post('/market-sold-comps-queue-worker') $$);`
2. **Sold comps enqueue-due** (Phase 2/3, new — pure SQL, no HTTP):
  - `select cron.schedule('sold-comps-enqueue-due', '*/30 * * * *', $$ select public.market_sold_enqueue_due() $$);`
  - Iterates `dashboard_hot_movers` only. Enqueues a (card, finish) pair when `last_sold_ingest_at IS NULL` or `now() - last_sold_ingest_at >= interval '1 day'`. Replaces the previous daily + every-10-min crons.
  - The natural pickup latency for a newly-promoted hot mover is at most 30 minutes after the tcgcsv catalog ingest finishes (which is what repopulates `dashboard_hot_movers`).
3. **TCGcsv catalog daily ingest** — replaces [.github/workflows/tcgcsv-catalog-cron.yml](.github/workflows/tcgcsv-catalog-cron.yml) (20:20 UTC chained loop):
  - The `tcgcsv-catalog-scheduled-ingest` edge function already exists.
  - `select cron.schedule('tcgcsv-catalog-ingest', '20 20 * * *', $$ select private.cron_post('/tcgcsv-catalog-scheduled-ingest') $$);`
4. **Market BIN comps ingest** — replaces [.github/workflows/market-comps-cron.yml](.github/workflows/market-comps-cron.yml) (manual `workflow_dispatch` today):
  - Build orchestrator `market-comps-scheduled-ingest` (mirror of `tcgcsv-catalog-scheduled-ingest`) that chains `market-comps-ingest` until `completed:true`. This is needed because BIN comps still operate on the legacy "iterate all cards" model.
  - Optional weekly safety-net schedule: `select cron.schedule('market-comps-weekly-ingest', '0 3 * * 0', $$ select private.cron_post('/market-comps-scheduled-ingest') $$);`
  - Manual operator path: keep the existing CLI [listing-pipeline/cli/run-market-comps-ingest.ts](listing-pipeline/cli/run-market-comps-ingest.ts).
  - **Note:** `recompute_pokemon_market_tiers` still exists and is consumed by the BIN/active path. Scheduling it is **out of scope for this plan**; it can be invoked manually via SQL by ops as needed.
5. **TCGplayer failed-group retry** (new — see "TCGplayer per-group failure tracking" below):
  - `select cron.schedule('tcgcsv-catalog-retry-failed', '0 21,23,1,3,5 * * *', $$ select private.cron_post('/tcgcsv-catalog-retry-failed') $$);`
  - Runs at 21:00, 23:00, 01:00, 03:00, 05:00 UTC — i.e. between the 20:20 UTC full ingest and ~06:00 UTC. Each tick re-runs only groups that are still in `tcgcsv_ingest_failed_groups` for today; no-op when the table is empty.

### TCGplayer per-group failure tracking (single-day retry contract)

The current ingest flow ([supabase/functions/pokemon-card-images-ingest/index.ts](supabase/functions/pokemon-card-images-ingest/index.ts) lines ~254-339) walks groups by offset (`startGroupIndex`) and `push`es errors into a response array but does not persist which `groupId`s failed. To honor "only re-fetch the failed batch":

#### Schema (new)

- Migration `supabase/migrations/<ts>_tcgcsv_failed_groups.sql`:
  - `create table public.tcgcsv_ingest_failed_groups (group_id int primary key, name text, ingest_run_date date not null default (now() at time zone 'utc')::date, attempts int not null default 0, max_attempts int not null default 3, last_attempt_at timestamptz, last_error text);`
  - Row exists per group that failed at any point today. Successful processing **deletes** the row. The retry edge function refuses any group whose `attempts >= max_attempts`.
  - `create table public.tcgcsv_group_last_success_date (group_id int primary key, last_success_date date not null);`
  - Upserted by `pokemon-card-images-ingest` on each successful group (regardless of mode). Used by the non-`targetGroupIds` iteration path for the same-day skip check — single point-lookup per group, zero join cost, doubles as a permanent audit log.
  - Optional index on `tcgcsv_ingest_failed_groups.ingest_run_date` for cleanup queries.

#### Changes to `pokemon-card-images-ingest`

- Add request body field `targetGroupIds: number[]`. When present:
  - Skip the `startGroupIndex` / `groupsPerRun` cursor logic entirely.
  - Iterate only over `allGroups` whose `groupId` is in `targetGroupIds`.
  - Set `done: true` after the targeted batch (no `nextStartGroupIndex`).
- After processing each group (regardless of `targetGroupIds` mode):
  - On full success: `delete from tcgcsv_ingest_failed_groups where group_id = ?` (idempotent). `insert into tcgcsv_group_last_success_date ... on conflict (group_id) do update set last_success_date = today`.
  - On error: `insert ... on conflict (group_id) do update set attempts = excluded.attempts + 1, last_attempt_at = now(), last_error = excluded.last_error, ingest_run_date = (now() at time zone 'utc')::date`.
- **Same-day skip (non-`targetGroupIds` mode):** at the top of each group iteration, check `tcgcsv_group_last_success_date` — if `last_success_date = today`, skip immediately. Prevents the daily orchestrator from re-processing a group already fixed by the retry path.
- Note that `emergencyBatch=true` already exists with related semantics (clears `ingest_running` without generation bump); the new `targetGroupIds` path implicitly runs as an emergency batch (no generation bump, no `set_listing_catalog_ingest_running(false)` at the end unless the retry table is fully drained).

#### New edge function `tcgcsv-catalog-retry-failed`

- Auth: `x-cron-secret` only.
- Logic:
  1. **Gate:** check `listing_catalog_meta.tcgcsv_ingest_running`. If `true`, return `{ ok: true, skipped: true, reason: 'ingest_running' }` immediately. **This gate is mandatory, not optional** — running retries while the main ingest is in flight risks concurrent group processing, snapshot duplication, and ambiguous generation bump state.
  2. `select group_id from public.tcgcsv_ingest_failed_groups where ingest_run_date = (now() at time zone 'utc')::date and attempts < max_attempts order by attempts asc, group_id asc limit POKEMON_CARD_IMAGES_RETRY_BATCH (default 8);`
  3. If empty, return `{ ok: true, retried: 0 }` and stop.
  4. POST to `pokemon-card-images-ingest` with `{ targetGroupIds, emergencyBatch: true }`. The ingest function updates `tcgcsv_ingest_failed_groups` and `tcgcsv_group_last_success_date` per-group.
  5. Return summary: `{ retried, succeeded, stillFailing }`.
- Mirror [supabase/functions/tcgcsv-catalog-scheduled-ingest/index.ts](supabase/functions/tcgcsv-catalog-scheduled-ingest/index.ts) structure for consistency.

#### Generation bump and `ingest_running` semantics

- `finalize_listing_catalog_generation_bump()` runs on `done:true` for the regular nightly orchestrator. The retry path **must not** bump generation.
- `pokemon-card-images-ingest` already has `runIsGenerationBumpEligible = !emergencyBatch || fullNightlyRerun` — retries set `emergencyBatch=true` and never `fullNightlyRerun=true`, so the existing guard is sufficient. Verify and document this in the edge function's header comment.

### Frontend / edge-function changes already covered earlier

- Phase 1 already removes the per-mount client trigger and the "Refresh sold comps" button.
- Phase 2 deletes `market-sold-comps-card-fetch`, `market-sold-comps-hot-refresh`, and `market-sold-comps-ingest` edge functions. After that deletion lands, Phase 3 just needs to make sure no schedules or CLIs reference them.

### Observability replacement

GitHub Actions' built-in "email me on failure" disappears. Replace with:

- Postgres view `public.cron_recent_failures` selecting from `cron.job_run_details where status != 'succeeded' and start_time > now() - interval '7 days' order by start_time desc` — catches SQL-level cron failures.
- `public.cron_http_errors` table (defined above) — catches HTTP-level edge function failures detected by `private.cron_post` on the subsequent tick, plus failures written directly by edge functions.
- Read-only admin section in [listing-admin/src/PokemonDashboard.tsx](listing-admin/src/PokemonDashboard.tsx) (or a new `/admin/cron` route) that shows both `cron_recent_failures` and `cron_http_errors`. Includes `market_sold_finish_dead_letter` for dead-lettered queue items and `tcgcsv_ingest_failed_groups` for in-flight TCGPlayer group failures. RLS: restrict to authenticated admin role.
- Optional: a pg_cron job `'cron-failure-alert'` that posts to a webhook (Slack/Discord/email-via-resend) when either table has rows newer than the last alert checkpoint.

### Files deleted after the schedules are verified live

- [.github/workflows/tcgcsv-catalog-cron.yml](.github/workflows/tcgcsv-catalog-cron.yml)
- [.github/workflows/market-comps-cron.yml](.github/workflows/market-comps-cron.yml)
- [.github/workflows/market-sold-comps-cron.yml](.github/workflows/market-sold-comps-cron.yml)
- [.github/workflows/market-sold-comps-ingest.yml](.github/workflows/market-sold-comps-ingest.yml)
- The `.github/workflows/` directory if no other workflows remain.
- GitHub repo secrets that become dead: `SUPABASE_*_INGEST_URL` entries (the cron URLs); `LISTING_CRON_SECRET` stays (it's also the value stored in Vault).

### Documentation updates (same PR)

- Update [.cursor/rules/ebay-sold-comps.mdc](.cursor/rules/ebay-sold-comps.mdc) "Cron + ops" section: replace GH Actions workflow references with pg_cron schedule names.
- Update [AGENTS.md](AGENTS.md) maintenance policy: add explicit guidance "**Do not add `.github/workflows/*.yml` for scheduling. All scheduled work lives in pg_cron via migrations.**"
- Update [README.md](README.md) and [listing-pipeline/README.md](listing-pipeline/README.md) where GH Actions secrets / URLs are described.

## Phase 4 — Hover prefetch + UX polish (D6)

**DB-only. No Edge calls. No enqueue.** The sold comps Edge endpoints are deleted in Phase 2; this phase touches only the TanStack cache layer.

Deliverables:

- In [listing-admin/src/PokemonDashboard.tsx](listing-admin/src/PokemonDashboard.tsx), add `onMouseEnter` / `onFocus` on each grid row that calls `queryClient.prefetchQuery(["card-detail", id], ...)`.
- The `queryFn` issues the exact same two DB reads as `loadCardAndSold`: one select against `pokemon_card_images_with_market_activity` and one select against `market_sold_comps` for that card id. No Edge function calls whatsoever.
- This means navigating to a card detail page after hovering hits the TanStack cache and renders immediately with zero network round-trips.
- Debounce hovers (200 ms) and cap concurrent prefetches (e.g. 3) to avoid spraying the DB on cursor sweeps.

## Phase 5 — Snapshot semantics (B4)

B2 (batch reads in hot-refresh) is moot because hot-refresh is deleted in Phase 2. The B4 snapshot work is the only piece left:

- In [supabase/functions/_shared/listing/market_sold_comps_ingest_card.ts](supabase/functions/_shared/listing/market_sold_comps_ingest_card.ts) (or its split successors `prepareCardSoldFinishes` / `processSoldFinish` from Phase 2):
  - **Always** bump `market_sold_comps.updated_at` on every successful Finding fetch, even when `average_price_cents` and `sample_size` are unchanged. The current unconditional upsert already does this — preserve that behavior so "Sold as of Xm ago" stays honest.
  - **Snapshot only on change:** read the existing `(average_price_cents, sample_size)` for each finish before the upsert; only push a row to `market_sold_comp_snapshots` when one of them differs. Reduces snapshot table growth by an order of magnitude on slow-moving cards.
  - Per-finish processing is now invoked from the queue worker, so the multi-row upsert optimization shrinks to a single row per call (no longer needed).
- Update [.cursor/rules/ebay-sold-comps.mdc](.cursor/rules/ebay-sold-comps.mdc) "Invariants & gotchas" to document both semantics: `updated_at` = "last checked"; snapshot row = "value changed".

## Phase 6 — Structural denormalization (gated, B6 + D3)

Phase 6 (CDN caching of card-fetch) is **dropped** — the card-fetch endpoint no longer exists.

B7 has been promoted to Phase 2 infrastructure. What's left here is the most invasive structural piece — defer until Phases 1-3 are measured. Only ship if detail-page DB latency is still insufficient.

- B6 + D3: New table `public.pokemon_card_sold_summary` keyed on `(pokemon_card_image_id, card_type)` mirroring `market_sold_comps` columns plus `is_hot_mover boolean` and `last_sold_ingest_at`. Maintained by trigger on `market_sold_comps` insert/update/delete and on `pokemon_card_market_refresh` updates. New RPC `public.card_detail_bundle(p_card_id uuid)` returns card row + sold summary array + bin rows + last refresh meta in one call. Frontend swap in [listing-admin/src/CardDetailPage.tsx](listing-admin/src/CardDetailPage.tsx) `loadCardAndSold` to a single RPC call.

## Tests

All new SQL functions and triggers are tested via **Node integration tests (Jest) against a local `supabase start` instance** — no new test tooling, consistent with `__tests__/listingPipeline/`.

### SQL function and trigger tests (`__tests__/listingPipeline/soldCompsQueue.test.ts`)

- **`consume_finding_call`**
  - Lazy refill math: tokens advance correctly based on `now() - last_refill_at`.
  - `p_n = 0` peek: returns true when tokens available, does not reduce `tokens_available`, triggers refill.
  - `p_n > 0` consume: atomically subtracts tokens; returns false when `calls_used + p_n > daily_cap`.
  - Over-cap guard: budget exhausted on day boundary, first call of new UTC day refills.

- **`tcgplayer_active_finishes` SQL mirror**
  - Normal + Holo + Reverse Holo all active: returns all three.
  - Normal dropped when Normal primary cents == Holo primary cents.
  - Key variants: `"Holofoil"` and `"holofoil"` both recognized as Holo.
  - Legacy `tcgplayer_price_cents` counts as Normal signal.
  - NULL `tcgplayer_prices_by_finish`: returns all three (no-delete fallback).
  - Results match `tcgplayerActiveFinishes()` TypeScript output for the same fixture data.

- **Finish-sync trigger (`trg_sync_market_sold_comps_finishes`)**
  - Fires when `tcgplayer_prices_by_finish` goes NULL → non-NULL: deletes excluded `market_sold_comps` rows for that card.
  - Does not fire on subsequent `tcgplayer_prices_by_finish` updates (data already set).
  - Does not fire for non-hot-mover vs hot-mover distinction — applies to all cards.
  - Non-active finishes are deleted; active finishes are left untouched.

- **`market_sold_enqueue`**
  - Refuses card not in `dashboard_hot_movers`.
  - Refuses card whose `last_sold_ingest_at` is within 24 h.
  - New card (NULL `last_sold_ingest_at`) is enqueued.
  - Priority is `greatest(existing, p_priority)` — re-enqueue with lower priority leaves existing priority intact.
  - Lease preservation: if `lease_until > now()`, only priority updates; `lease_until` is unchanged.
  - Lease expired: upsert proceeds normally.

- **`market_sold_enqueue_due`**
  - Priority mapping: rank 1 → priority 99, rank 24 → priority 76.
  - Skips cards ingested within 24 h.
  - Enqueues cards with NULL `last_sold_ingest_at`.
  - Only enqueues active finishes (calls `tcgplayer_active_finishes`).
  - Returns correct count of newly enqueued rows.

- **`market_sold_dequeue`**
  - Returns rows ordered by `priority desc, enqueued_at asc`.
  - Applies `p_max_per_card` cap — third finish for same card is not returned in same call.
  - Sets `lease_until = now() + interval '5 minutes'` on dequeued rows.
  - Skips rows with active leases.

### Queue worker edge function tests (`__tests__/listingPipeline/soldCompsWorker.test.ts`)

- Advisory lock early-return: when lock is already held, returns `{ skipped: true, reason: 'lock_held' }` without touching the queue.
- Budget exhausted before dequeue: returns `{ processed: 0, reason: 'budget_exhausted' }`.
- Token exhaustion mid-batch: items processed up to budget; remaining items have `lease_until` cleared and stay in queue.
- Successful finish: queue row deleted, `market_sold_comps` upserted, `pokemon_card_market_refresh` updated.
- Failed finish with retries remaining: `attempts` incremented, `lease_until` set to backoff interval.
- Dead letter promotion: after `MARKET_SOLD_COMPS_MAX_ATTEMPTS` failures, queue row deleted, `market_sold_finish_dead_letter` row inserted with `search_query` and `retry_after`.

### Phase 1 frontend tests (`listing-admin/src/PokemonDashboard.test.tsx` + new `CardDetailPage.test.tsx`)

- Realtime delta merge on `PokemonDashboard`: `market_sold_comps_changes` payload updates `soldCompsByKey` without triggering a full re-select.
- `rAF` debounce coalesces rapid realtime payloads into a single state update.
- `CardDetailPage` sold section: no "Refresh" button rendered.
- "Sold as of Xm ago" sources from freshest `market_sold_comps.updated_at` across all finishes (not from deleted `soldFetchedMeta`).
- "No sold comp data yet" shown when no rows exist for any finish.
- Realtime subscription on `CardDetailPage`: incoming payload merges into `soldByFinish` map.

### Phase 5 snapshot tests (`__tests__/listingPipeline/soldCompsSnapshot.test.ts`)

- `processSoldFinish` with unchanged `(average_price_cents, sample_size)`: upserts `market_sold_comps` (bumps `updated_at`), does **not** insert into `market_sold_comp_snapshots`.
- `processSoldFinish` with changed value: upserts and inserts snapshot.

## Risks, outliers, and decision gates

- Phase 1 — users no longer see fresh values on page open. They see the last queue-worker-written value, with a "Sold as of Xm ago" label that's bumped on every successful fetch attempt (Phase 5 B4).
- Phase 1 — confirmed: no manual refresh button, no enqueue button, no admin escape hatch from `listing-admin`. Operator backfills go through `psql` + `market_sold_force_enqueue(...)` only.
- Phase 2 — **non-hot-movers never auto-refresh.** A card that drops out of the top-24 keeps its last-known sold data forever (until it re-enters). A card that has never been a hot mover may have no sold data at all. This is the intended trade-off; surface it in the rule doc and in the card detail page's "No sold comp data yet" state.
- Phase 2 — `dashboard_hot_movers` only repopulates when `finalize_listing_catalog_generation_bump()` runs (i.e. once daily after the tcgcsv catalog ingest). The hot-mover set is therefore stable for ~24 h. If a card spikes mid-day, it won't enter the refresh queue until the next catalog ingest cycle. Mitigated by the 20:20 UTC catalog ingest landing well before US-evening dashboard traffic.
- Phase 2 — queue depth can grow if Finding budget is exhausted day after day. Mitigation: the 24h window check in `market_sold_enqueue` prevents the same card from re-entering the queue. Worst case is a one-time backlog when budget is freshly tight; with only 24 cards × ~3 finishes ≈ 72 calls/day the budget headroom is comfortable.
- Phase 2 — single-writer invariant must be enforced by both the advisory lock (runtime) and a CI grep guard (build time). After Phase 2 lands, `git grep -n 'from("market_sold_comps")' | grep -v queue-worker` in CI is cheap insurance.
- Phase 2 — finish-sync trigger fires once per card (on first TCGPlayer data). If a card enters the DB before TCGPlayer data is available, it may temporarily hold up to 3 `market_sold_comps` rows; the trigger cleans them up when TCGPlayer data arrives. This is expected and correct behavior.
- Phase 3 hard dependency: `pg_cron` + `pg_net` extensions must be available. Verify in Studio → Database → Extensions before merging the migration.
- Phase 3 secret storage: `pg_net` calls need the cron secret and edge function URL; both are stored in Supabase Vault via `private.cron_post`. Never embed either in migration SQL or in `cron.job.command`.
- Phase 3 observability: SQL-level cron failures are caught by `cron_recent_failures` (from `cron.job_run_details`). HTTP-level edge function failures are caught by `cron_http_errors` (populated by `private.cron_post` on the next tick + by edge functions directly). Together these replace GH Actions' failure emails.
- Phase 3 long-running orchestrator: `tcgcsv-catalog-scheduled-ingest` and the new `market-comps-scheduled-ingest` must fit inside Edge's wall-clock limits. Each already chunks via cursors.
- Phase 3 — queue worker tick (every minute) means 1,440 `pg_net` calls/day. Confirm Supabase pg_net rate limits accommodate this; if not, lower to `*/2 * * * *` and double per-tick capacity.
- Phase 3 TCGplayer retry — **must not** race the daily orchestrator. **Mandatory mitigation:** `tcgcsv-catalog-retry-failed` returns early with `{ skipped: true, reason: 'ingest_running' }` when `listing_catalog_meta.tcgcsv_ingest_running = true`. This is required, not optional.
- Phase 3 TCGplayer retry — must not bump `tcgcsv_catalog_generation`. Retries always set `emergencyBatch=true`, routed through the existing `runIsGenerationBumpEligible` guard.
- Phase 3 TCGplayer retry — `tcgcsv_group_last_success_date` same-day skip ensures targeted retries only act on groups in `tcgcsv_ingest_failed_groups`; never duplicates a successful day's snapshot.
- Phase 5 B4 — confirmed no external consumers of `market_sold_comp_snapshots`; change-detected-only inserts are safe.
- Phase 6 (structural denorm) trigger semantics must not deadlock with the worker's writes; only build if measured DB latency on `loadCardAndSold` is a real bottleneck.
- Decision gate after Phase 3: re-measure dashboard time-to-data, queue depth at peak, and Finding-call usage vs. budget; only proceed to Phases 5-6 if metrics still miss target.

## Decisions captured

- **No on-demand refresh from card detail page.** Opening a card detail page must not trigger eBay calls. The card detail page reads `market_sold_comps` directly from the DB and subscribes to realtime.
- **No manual refresh button anywhere in the app.** The user is a pure observer for sold comps. Operator backfills happen only via [listing-pipeline/cli/](listing-pipeline/cli/) or raw `psql`.
- **Single writer for sold comp data.** `market-sold-comps-queue-worker` is the only edge function that writes `market_sold_comps` / `market_sold_comp_snapshots` / `pokemon_card_market_refresh`. Enforced at runtime by a Postgres advisory lock and at build time by a CI grep guard.
- **`dashboard_hot_movers` is the sole signal for sold-comp refresh timing.** In the top-24 → refresh once per day. Not in the top-24 → never auto-refreshed. The `refresh_tier` column and `recompute_pokemon_market_tiers` function are not consulted for sold comps.
- **Rank = queue priority.** Lower rank numbers are dequeued first; cadence is uniform at 24 h.
- **No same-day duplicate refresh per card.** Enforced by an `interval '1 day'` check (hardcoded) against `pokemon_card_market_refresh.last_sold_ingest_at` inside `market_sold_enqueue`.
- **Lease preservation on re-enqueue.** `market_sold_enqueue` only updates `priority` when a queue row has an active lease; `lease_until` is never reset by the enqueue path.
- **TCGPlayer is the authoritative finish scope.** `market_sold_comps` must never hold a finish not recognized by TCGPlayer. Cleanup is trigger-driven, fires once per card on first TCGPlayer data arrival, and applies to all cards (hot-movers and non-hot-movers).
- **Finish sets are immutable after the initial TCGPlayer sync.** The finish-sync trigger fires exactly once per card (`OLD.tcgplayer_prices_by_finish IS NULL → non-NULL`). No re-evaluation on subsequent updates.
- **SQL mirror of `tcgplayerActiveFinishes()` lives in `public.tcgplayer_active_finishes(uuid)`.** Must stay in sync with Edge and frontend TypeScript implementations. All three are tested.
- **Scheduler:** pg_cron for everything. **All GitHub Actions schedules are retired in Phase 3.**
- **Both cron secret and edge function base URL stored in Vault.** `private.cron_post` reads both. Never hardcoded in SQL.
- **`tcgcsv-catalog-retry-failed` gates on `listing_catalog_meta.tcgcsv_ingest_running = false`.** This is mandatory.
- **Same-day TCGPlayer group skip uses `tcgcsv_group_last_success_date` table.** Single point-lookup per group; permanent audit log.
- **Snapshot semantics:** snapshot inserts are change-detected only; `market_sold_comps.updated_at` is bumped on every successful fetch so the UI's "Sold as of Xm ago" stays honest.
- **Tests:** Node integration tests (Jest) against local `supabase start`. No pgTAP, no new tooling.
- **BIN comps are intentionally out of scope.** A companion plan will apply the same architecture to the BIN path.
- **Phase 4 is pure DB read.** Hover/focus prefetch calls the same two DB selects as `loadCardAndSold`. No Edge calls.
- **pg_net HTTP failures are observable.** `private.cron_post` detects prior failed responses and writes to `cron_http_errors`. Edge functions write failure rows directly on non-OK errors.

### Assumptions to confirm (flag in implementation PR if wrong)

- **BIN comps on the card detail page** still call `market-comps-card-fetch` on mount. This is intentional and in scope for the companion BIN plan, not this plan.
- **The 24-hour interval is hardcoded** (no env override). Speak up before implementation if env-tunable cadence is needed.
- **`pg_net` rate limits** on this Supabase project accommodate 1,440 calls/day for the 1-minute worker tick. Verify before Phase 3 merges; if not, adjust schedule to `*/2 * * * *`.
- **`cron.job_run_details`** is available on this Supabase project (Pro+ plan feature). Verify in Studio before merging Phase 3.

## Out of scope

- BIN / Browse data improvements (`market_rss_cards`, `market_rss_active_observations`, etc.) are a separate plan. **Exception:** Phase 3 retires the BIN comps GH Actions workflow and adds a `market-comps-scheduled-ingest` orchestrator + optional weekly schedule, because the user's "no GitHub Actions" mandate forces it.
- Hot-mover ranking semantics (the `dashboard_hot_movers` top-24 derivation) are unchanged.
- `pokemon_card_market_refresh.refresh_tier` and `recompute_pokemon_market_tiers` are **untouched but unused by the sold path**. They continue to serve the BIN/active comps cadence.
- TCGplayer fetching frequency stays at once-per-day.
- Listing pipeline CLIs (`listing-pipeline/cli/`*) stay as the manual operator path; they are not removed.
