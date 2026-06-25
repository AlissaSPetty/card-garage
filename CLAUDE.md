# CLAUDE.md — tcgcard-research-price-app

**This is the primary entry point for all AI agents.** Read this file first. Do not index the entire repository. After reading this file, open only the files directly relevant to your assigned task.

---

## What This App Is

A **Pokémon TCG market-intelligence platform** for operators/sellers. It unifies three data sources on a single catalog of 250k+ cards:

- **TCGplayer prices** — nightly sync via [tcgcsv.com](https://tcgcsv.com) (free, no API key)
- **eBay sold comps** — per-finish (Normal / Holo / Reverse Holo) via eBay Finding API
- **eBay active BIN comps** — Browse API, triggered on card detail page view (cooldown-gated)

The catalog grid shows sold + TCGplayer prices. BIN (active listings) data appears only on the card detail page. A **Hot 24** widget surfaces the top-24 cards by TCGplayer price movement, and those are the only cards that auto-refresh sold comps.

**Current status:** Public sign-up shipped (magic link, email confirmation required). Stripe billing shipped (Seller Pro $12/mo, 14-day trial). Roadmap includes tier gating (MVP-03), price alerts, and a card scanner.

---

## Repository Layout

```
tcgcard-research-price-app/
├── CLAUDE.md                          ← you are here; primary agent entry point
├── AGENTS.md                          ← brief repo map; points here
├── README.md                          ← setup / quick-start for humans
├── supabase/
│   ├── migrations/                    ← all schema changes (Postgres + pg_cron)
│   └── functions/                     ← Deno Edge Functions (Supabase)
│       ├── _shared/listing/           ← shared TypeScript modules
│       ├── market-sold-comps-queue-worker/   ← SOLE writer to market_sold_comps
│       ├── market-observed-qty-poll/         ← observed sales: getItem qty deltas (pg_cron 2x/day)
│       ├── market-comps-ingest/              ← BIN comps batch (manual/operator)
│       ├── market-comps-card-fetch/          ← BIN comps on card detail view
│       ├── market-comps-scheduled-ingest/    ← BIN comps orchestrator (pg_cron weekly)
│       ├── pokemon-card-images-ingest/       ← TCGplayer catalog via tcgcsv
│       ├── tcgcsv-catalog-scheduled-ingest/ ← catalog orchestrator (pg_cron nightly)
│       ├── tcgcsv-catalog-retry-failed/     ← retry failed catalog groups
│       ├── ebay-oauth-start/                ← eBay OAuth flow (start)
│       ├── ebay-oauth-callback/             ← eBay OAuth flow (callback)
│       ├── stripe-create-checkout/          ← create Stripe Checkout Session (user JWT auth)
│       ├── stripe-create-portal/            ← create Stripe Customer Portal session (user JWT auth)
│       └── stripe-webhook/                  ← sync Stripe subscription state → billing_subscriptions (Stripe sig auth)
├── listing-admin/                     ← Vite + React operator UI
│   └── src/
│       ├── App.tsx                    ← auth shell + routing (delegates to AuthPage when unauthenticated)
│       ├── AuthPage.tsx               ← public sign-up/sign-in via magic link + ToS checkbox
│       ├── BillingPage.tsx            ← subscription tier display, Upgrade CTA, Manage Subscription link
│       ├── ThemeToggle.tsx            ← shared theme toggle button
│       ├── PokemonDashboard.tsx       ← main catalog grid + filters + sold comps
│       ├── CardDetailPage.tsx         ← per-card detail: BIN + sold + TCGplayer
│       ├── pokemonDashboardGridFetch.ts ← Supabase query for catalog grid
│       ├── listingCatalogStatus.ts    ← catalog ingest status RPC wrapper
│       ├── tcgFinishScope.ts          ← finish tri-sync (must match SQL + Edge)
│       ├── useCollection.ts           ← user collection hooks (query + adjust RPC)
│       ├── CollectionQuantityStepper.tsx ← shared − qty + stepper
│       ├── supabaseClient.ts          ← Supabase JS client init
│       ├── queryClient.ts             ← TanStack Query client + IDB persister
│       └── theme.ts                   ← light/dark theme helpers
├── ebay-finding-proxy/                ← Deno HTTP proxy deployed on Railway (card-garage.up.railway.app)
│   ├── index.ts                       ← forwards Finding API calls to svcs.ebay.com
│   └── Dockerfile                     ← denoland/deno:alpine, port 8080
├── listing-pipeline/                  ← Node tsx CLI scripts
│   └── cli/                          ← operator scripts (ingest, enqueue, etc.)
├── __tests__/                         ← Jest tests for shared pipeline logic
├── Market Research/                   ← Business plan, competitors, user stories
│   ├── PLATFORM_OVERVIEW.md          ← product strategy + roadmap summary
│   ├── BUSINESS_PLAN.md
│   ├── competitors/
│   └── user-stories/
└── .cursor/rules/                     ← agent behavior rules (Cursor + Claude)
    ├── platform-agent-onboarding.mdc  ← always-on: read order + invariants
    ├── ebay-sold-comps.mdc            ← sold comps subsystem deep reference
    ├── market-research-docs.mdc       ← doc conventions for Market Research/
    └── claude-md-maintenance.mdc      ← rule: keep this file current
```

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Database + Auth | Supabase (Postgres 15, RLS, Realtime, pg_cron, pg_net) |
| Edge Functions | Deno (Supabase Edge Functions) |
| Frontend | React 19, Vite 6, React Router 7, TanStack Query 5 |
| Frontend persistence | IndexedDB via `idb-keyval` + TanStack persister |
| Language | TypeScript ~5.9 throughout |
| CLI runtime | Node + `tsx` (listing-pipeline) |
| Testing | Jest 29 + ts-jest (root), Vitest 4 (listing-admin) |
| Scheduling | pg_cron only — no GitHub Actions cron |
| CI | GitHub Actions (`.github/workflows/`) — build/test only, not scheduling |

---

## Data Flows

### 1. TCGplayer Catalog (nightly)

```
tcgcsv.com (JSON) 
  → pokemon-card-images-ingest (Edge, per group/set)
  → pokemon_card_images (upsert on tcgplayer_product_id)
  → insert_tcgplayer_snapshots_if_changed() — change-only write to tcgplayer_price_snapshots
  → listing_catalog_meta (generation bump, realtime)
  → dashboard_hot_movers (repopulate top-24 by price delta)
```

- Orchestrated by `tcgcsv-catalog-scheduled-ingest` via pg_cron at **every 6 hours** (`20 */6 * * *`).
- `POKEMON_CARD_IMAGES_GROUPS_PER_RUN` defaults to 500 — the entire catalog is processed in a single `pokemon-card-images-ingest` call, so the orchestrator loop completes in one iteration. Override via env var if needed.
- Snapshot writes are **change-only**: a new `tcgplayer_price_snapshots` row is only inserted when `market_price_cents` differs from the last stored value. Cards with stable prices generate zero snapshot writes per ingest run.
- Failures tracked in `tcgcsv_ingest_failed_groups`; retried by `tcgcsv-catalog-retry-failed` (pg_cron 5x/day).
- Generation bump triggers `finalize_listing_catalog_generation_bump()`, which first calls `refresh_tcgplayer_price_deltas()` (materializes delta columns onto `pokemon_card_images`), then repopulates `dashboard_hot_movers` with the top-24 cards by delta. The refresh must run before finalize reads the deltas — this ordering is baked into `finalize` itself.
- **`refresh_tcgplayer_price_deltas()` performance:** Uses a single `MATERIALIZED` CTE with `ROW_NUMBER() OVER (PARTITION BY pokemon_card_image_id, sub_type_name ORDER BY ingested_at DESC)` — one index scan via `idx_tcgplayer_price_snapshots_card_ingested`, no sort step. `rn=1` = latest price, `rn=2` = previous price. The function carries `SET statement_timeout = '10min'` at the function level (migration `20260625020038`). The old two-scan self-join approach was timing out at the 2-minute database default as the snapshots table grew past ~500k rows.
- **`finalize_listing_catalog_generation_bump()` timeout:** Also carries `SET statement_timeout = '10min'` (migration `20260625032203`). Previously the session default (2 min) was restored after `refresh_tcgplayer_price_deltas()` returned, cancelling the hot-mover INSERT and meta UPDATE on slow runs.
- **`finalize` null-price guard:** Cards are only inserted into `dashboard_hot_movers` when `tcgplayer_price_cents IS NOT NULL` (migration `20260625_hot_movers_exclude_null_price_cards`). Rare vintage cards can have a non-null snapshot delta (from historical data) but a null current price when TCGplayer's live feed has no market data for them — without the guard they top the Hot 24 with "—" for price.
- **Finalize safety net:** `maybe_finalize_catalog_generation()` (pg_cron every 30 min) fires `finalize` if all groups have a success record for today, `ingest_running = false`, and `dashboard_hot_movers` hasn't been updated today. Catches the case where the Edge Function was killed before reaching the `done` path. Failed safety-net attempts are caught and written to `ingest_run_log` (`function_name='catalog-finalize'`, `triggered_by='safety_net'`, `ok=false`) so they are visible. Note: the safety net checks `ingest_running` first — a stuck `true` lock blocks it; use `SELECT public.force_catalog_finalize();` to clear the lock and run finalize in one call, or `SELECT * FROM catalog_finalize_status();` to diagnose first.

### 2. eBay Sold Comps (queue-based, hot movers only)

```
dashboard_hot_movers (top-24 cards)
  → market_sold_enqueue_due() [pg_cron every 30 min]
  → market_sold_finish_queue (one row per card+finish)
  → market-sold-comps-queue-worker [pg_cron every 10 min]
  → ebay-finding-proxy (Railway) → svcs.ebay.com Finding API (findCompletedItems, sold US)
    (fallback: eBay Browse API active-listing median, when EBAY_FINDING_PROXY_URL not set)
  → market_sold_comps (upsert) + market_sold_comp_snapshots (on change)
  → Realtime → listing-admin UI
```

- **Only top-24 hot movers auto-refresh.** Non-hot-mover cards keep their last-known sold data indefinitely.
- Budget-gated by `ebay_finding_budget` (token bucket, 5000 calls/day default).
- Dead-letters after `MARKET_SOLD_COMPS_MAX_ATTEMPTS` (default 5) failures.
- **Finding API status (2026-06):** eBay decommissioned the Finding API on 2025-02-05. `svcs.ebay.com` returns HTTP 503 (HTML error page) from nearly all IPs at nearly all times — the old "Cloudflare IP block" explanation is obsolete. The Railway proxy (`ebay-finding-proxy/`) still forwards requests because rare residual windows succeed, but Finding is now opportunistic gravy, not a reliable source. See `SOLD_COMPS_RELIABILITY_PLAN.md` for the approved multi-source strategy (PriceCharting baseline, Browse observation inference, source labeling).
- **No-overwrite semantics (Phase 0):** throttle/error responses (HTTP 503, HTML bodies, `ack=Failure`) throw and retry — they are never recorded as "no sold items". A verified-clean empty (ack=Success, 0 items) keeps the last-known-good comp values and bumps `market_sold_comps.last_checked_at` only. Cards park in the 365-day dormant tier only after 3 consecutive clean empties (`pokemon_card_market_refresh.consecutive_empty_sold_count`); cards ≥ $50 TCGplayer never park.
- **Background sweep (resized, Phase 4):** `market_sold_sweep_background(p_observed_batch, p_ppt_batch)` only enqueues work the source chain can serve. Part A (every 30 min, priority 50 → 7-day cycle): non-hot-mover cards with usable observed summaries. Part B (`sold-comps-ppt-tranche`, hourly, priority 35 → 30-day cycle): priced (≥ $3) cards for PPT, PRIMARY FINISH ONLY, 24 cards/day to fit the credit budget.
- **Hot-mover failure plateau:** hot items that exhaust attempts park on a 6-hour lease (retried ~4x/day for residual Finding windows) instead of short-cycling, so they don't starve sweep items out of the batch.
- **PPT miss cache:** cards PPT doesn't know are recorded in `ppt_lookup_misses` and skipped for 7 days — lookups cost 2 credits and retry churn was draining the daily budget.
- **Sold-source fallback chain (worker, per queue item):** Finding proxy → **observed sales** (our own inferred events via `market_observed_sold_summary`; per finish; needs sample ≥ 3 within 30 days; `source='observed'`) → **PokemonPriceTracker** (card-level; primary finish only; `source='pokemonpricetracker'`) → retryable error.
- **Graded card separation:** When the Finding API returns results, graded listings (PSA / CGC / BGS / SGC / BCCG) are detected by title regex in `finding_sold_parse.ts` and routed to `graded_card_sold_comps` instead of the sold average. The ungraded average in `market_sold_comps` is graded-free. Browse API fallback uses query-level exclusion (`-PSA -CGC -BGS -SGC -BCCG -graded`) because title parsing isn't available on item summaries.
- **Observed-sales inference (Phase 3):** `market_observed_detect_disappearances()` (pg_cron every 30 min) turns vanished single-quantity BIN listings into probabilistic sale events; `market-observed-qty-poll` (Edge, 2x/day) polls Browse getItem `estimatedSoldQuantity` deltas on hot-mover listings for certain sales. Events accumulate permanently in `market_observed_sales`.

### 3. eBay BIN / Active Comps (demand-triggered)

```
User opens card detail page in listing-admin
  → market-comps-card-fetch (Edge, cooldown-gated)
  → eBay Browse API
  → market_rss_cards (upsert)
  → CardDetailPage displays BIN section
```

- Full catalog BIN backfill: `market-comps-scheduled-ingest` (pg_cron weekly, Sundays 03:00 UTC).
- Cooldown controlled by `MARKET_COMPS_CARD_COOLDOWN_MINUTES` env var.

---

## Key Database Tables

| Table | Role |
|-------|------|
| `pokemon_card_images` | Master catalog — 250k+ cards, TCGplayer prices + metadata |
| `pokemon_card_images_with_market_activity` | View: catalog + delta fields + last-comp timestamps |
| `market_sold_comps` | eBay sold comp aggregates by `(card_id, card_type)`. `updated_at` = value last refreshed with data; `last_checked_at` = last fetch attempt of any outcome |
| `market_sold_comp_snapshots` | Append-only sold comp history (inserted on value change) |
| `market_sold_finish_queue` | Work queue for sold comp refresh jobs |
| `market_sold_finish_dead_letter` | Failed queue items after max attempts. Auto-resurrected by daily pg_cron with decay (1d → 3d → 7d, max 3); hot movers are never dead-lettered |
| `market_sold_worker_lock` | Single-row claim lock enforcing the queue worker's single-writer guarantee |
| `market_sold_fetch_log` | Per-run worker summary (dequeued/processed/empties/errors); `market_sold_fetch_health` view aggregates the trailing 24 h; pruned to 30 days |
| `market_rss_cards` | eBay BIN (active listing) comps |
| `pokemon_card_market_refresh` | Per-card refresh timestamps + tiers |
| `dashboard_hot_movers` | Top-24 cards by price delta; gates sold enqueue |
| `listing_catalog_meta` | Single-row: catalog generation + ingest_running flag. RLS enabled — requires authenticated SELECT policy (added in `20260608000000`). |
| `ebay_finding_budget` | Token bucket: daily eBay API call budget |
| `ppt_api_budget` | Daily counter for PokemonPriceTracker credits (`consume_ppt_call()`, cap 96/day) |
| `market_observed_sales` | **Permanent** observed-sale events inferred from our Browse data: `qty_delta` (real sales, confidence 1.0) + `disappearance` (probabilistic, 0.5–0.9). The accumulating moat dataset |
| `market_listing_qty_observations` | estimatedSoldQuantity time series per listing (qty poller); pruned to 90 days |
| `browse_getitem_budget` | Daily cap on Browse getItem polling (`consume_browse_getitem_call()`, 400/day) |
| `ppt_lookup_misses` | Negative cache: cards not in PPT's database, skipped for 7 days to protect credits |
| `profiles` | One row per auth user — `email`, `display_name`, `agreed_to_terms_at` (set by `handle_new_user` trigger on first sign-up). RLS: users read/update own row only. |
| `billing_subscriptions` | One row per user — `stripe_customer_id`, `stripe_subscription_id`, `tier` (enum: free/collector_pro/seller_pro/collector_seller/shop), `status` (enum: active/trialing/past_due/canceled/incomplete), `current_period_end`. Provisioned free on sign-up by `handle_new_user`; all paid writes via `stripe-webhook` service role. RLS: users SELECT own row only. |
| `stripe_webhook_events` | Idempotency log — one row per processed Stripe event ID (`evt_...`). Service role only; no authenticated grants. |
| `lp_ebay_accounts` | eBay OAuth tokens per user |
| `user_collections` | Per-user collection headers. One implicit default per user today (`is_default` + partial unique index); designed so named collections later need no schema change |
| `user_collection_cards` | Owned quantities per `(collection, card, card_type)`. Per-user RLS; delete-at-zero (`check quantity > 0`). All writes go through the `collection_adjust_quantity(card_id, card_type, delta)` RPC — atomic delta upsert returning the new quantity; the app's only frontend write path |
| `tcgplayer_price_snapshots` | TCGplayer price change-log per card+finish — change-only writes; pruned to 1 row/card/day for data >48h by pg_cron |
| `market_rss_active_observations` | Append-only BIN listing observation log; pruned to last 30 days by pg_cron |
| `graded_card_sold_comps` | Individual graded card sold prices extracted from Finding API responses — excluded from `market_sold_comps` averages (ungraded-only). Columns: `pokemon_card_image_id`, `card_type`, `grading_company` (PSA/CGC/BGS/SGC/BCCG), `grade`, `price_cents`, `sold_at`, `source`. RLS: authenticated SELECT. Written by `processSoldFinish()` when Finding API returns graded listings. |
| `tcgcsv_ingest_failed_groups` | Failed catalog groups pending retry |
| `tcgcsv_group_last_success_date` | Per-group success log (skip same-day re-ingest) |
| `ingest_run_log` | Unified run log for all large-data ingest calls. One row per function invocation: `function_name` (`pokemon-card-images-ingest`, `catalog-finalize`, future callers), `triggered_by`, `ok`, `done`, `items_processed/skipped/failed`, `rows_written`, `error_summary`, `meta` (function-specific jsonb). Pruned to 30 days. Query: `select function_name, ran_at, ok, done, items_processed, items_failed, error_summary from ingest_run_log order by ran_at desc limit 50;` |
| `cron_http_errors` | HTTP-level edge function failures from pg_cron |

---

## Key Shared Modules (`supabase/functions/_shared/listing/`)

| File | Purpose |
|------|---------|
| `tcg_finish_scope.ts` | `tcgplayerActiveFinishes()` — must stay in sync with SQL + frontend |
| `market_sold_comps_ingest_card.ts` | `processSoldFinish()`, `prepareCardSoldFinishes()` |
| `market_comps_ingest_card.ts` | BIN comp ingest logic |
| `market_comps.ts` | eBay search strings + canonical card titles. **Two query functions:** `ebayFindingSearchQuery()` (no graded exclusions — used for Finding API, graded listings are filtered at parse time) and `ebayCompSearchQuery()` (appends `-PSA -CGC -BGS -SGC -BCCG -graded` — used for Browse/BIN where title parsing is not available) |
| `graded_detect.ts` | Pure utility: `detectGradedInfo(title)` — extracts grading company + grade from an eBay listing title. No Deno deps, Jest-testable |
| `rss_market.ts` | Price/shipping rings, averages |
| `ebay_market.ts` | `fetchSoldCompsAverageCents()` — Finding API via Railway proxy, Browse API fallback. Returns avg/min/max/most-recent + `source` + `gradedItems`. Browse fallback appends graded exclusions to the query. |
| `finding_sold_parse.ts` | Pure parser for findCompletedItems bodies (error vs clean-empty vs data) — Jest-tested, no Deno deps. Detects graded listings by title and returns them in `gradedItems` separately from the ungraded average. |
| `pokemon_price_tracker.ts` | PokemonPriceTracker sold-data source — joins on `tcgplayer_product_id`, strict ungraded-sold extractor (refuses unknown shapes), used as Finding-failure fallback for a card's primary finish only |
| `browse_item_qty.ts` | Pure parser for Browse getItem `estimatedSoldQuantity` — Jest-tested, feeds the qty-delta observed-sales method |
| `ebay_env.ts` | eBay credential helpers |
| `types.ts` | Shared TypeScript types |

---

## Frontend: `listing-admin/src/`

| File | Role |
|------|------|
| `App.tsx` | Auth shell — routing, session management via `getSession` + `onAuthStateChange`. Delegates unauthenticated rendering to `AuthPage`. |
| `AuthPage.tsx` | Public auth UI — magic link sign-in (email + ToS checkbox → `signInWithOtp`). Modes: `request-link` → `check-email`. Mode is local state; resets on sign-out automatically. |
| `BillingPage.tsx` | `/billing` route — current tier + status display, past-due banner, Upgrade CTA (→ `stripe-create-checkout`), Manage Subscription (→ `stripe-create-portal`). Exports `BILLING_QUERY_PREFIX` used to exclude billing data from IDB persistence. |
| `ThemeToggle.tsx` | Shared theme toggle button — used in `AuthPage` and the App loading shell. |
| `PokemonDashboard.tsx` | Catalog grid — filters (name, series, set, card number, sort), pagination, sold comps (read-only), Realtime channel for live sold updates, hover-prefetch for card detail. **On first load** auto-selects the newest released series+set (release date ≤ today) sorted price high→low via `pickNewestReleasedName()`. **Clear filters** resets to that same default (not to empty). **Filter behavior:** typing in the name field clears series/set/card_number so the search spans the full catalog; then picking series/set/card_number is additive and narrows the name results. Grid shows a loading spinner (not stale IDB data) whenever a fetch is in progress and no frozen snapshot is active. Renders the **Hot 24 widget** (horizontal scroll strip) above the filters when `dashboard_hot_movers` has rows; widget is hidden when empty. Hot 24 shows: rank + name, card image (shimmy on hover), set, card number, rarity, current TCGplayer price + previous price, and delta. Deltas and prices come from `dashboard_hot_movers` + `pokemon_card_images` directly — NOT the view (view delta columns are null for these cards). **Hot 24 sold label:** shows "eBay last sold", "eBay last sold (est)" for inferred/asking-price sources, or "PPT* last sold" for PokemonPriceTracker; no source badge shown. A footnote below the widget explains "* PPT = PokémonPriceTracker (3rd party)". Each tile's per-finish pricing table has an **Owned** column with a collection quantity stepper (`CollectionQuantityStepper`). |
| `CardDetailPage.tsx` | Per-card: TCGplayer per-finish prices, BIN comps (calls Edge on mount), sold comps (read-only, Realtime subscription). **Progressive loading**: page skeleton renders immediately; card identity, sold comps, and graded comps fetch in parallel — each section fills in independently. Sold values show source badge, min–max range, staleness styling, and a "last checked" note when checks found no newer sales. Market Overview section also includes a **Graded (eBay sold)** table showing individual graded sale records from `graded_card_sold_comps`, paginated at 10 rows, only rendered when data exists. Renders `PriceHistoryChart` between market overview and BIN sections. The top identity article includes an "In my collection" panel (per-finish steppers; renders the union of active + owned finishes so owned finishes that lose TCGplayer pricing stay decrementable) |
| `PriceHistoryChart.tsx` | Recharts line chart of daily TCGplayer market price per finish, read from `tcgplayer_price_snapshots`. Change-only snapshot rows are collapsed to last-per-day and forward-filled into a per-day series (step lines). Hidden behind a "not enough history" note until ≥2 days of data |
| `soldCompSource.ts` | Phase 5 trust signals: `soldSourceMeta()` (source → badge label/tooltip/variant) + `soldStaleness()` (fresh < 7d, aging 7–21d, stale > 21d). Both sold-comp views use it |
| `pokemonDashboardGridFetch.ts` | `fetchPokemonDashboardGrid()` — queries `pokemon_card_images_with_market_activity` with filters + pagination. All filters are additive; name + series/set narrow results together. |
| `listingCatalogStatus.ts` | Calls `listing_catalog_status()` RPC for ingest status. Handles PostgREST bigint-as-string coercion for the `generation` field. |
| `tcgFinishScope.ts` | `tcgplayerActiveFinishes()` — **must stay in sync** with `_shared/listing/tcg_finish_scope.ts` and SQL `tcgplayer_active_finishes()` |
| `useCollection.ts` | Collection hooks: `useCollectionQuantities(userId)` (whole collection as a `cardId::finish → qty` map) + `useCollectionAdjust(userId)` (optimistic mutation wrapping the `collection_adjust_quantity` RPC; reconciles to the server quantity only when it is the last in-flight adjust for that card+finish) |
| `CollectionQuantityStepper.tsx` | Presentational − qty + stepper shared by grid tiles and card detail; stops click propagation; minus disabled at 0 |
| `queryClient.ts` | TanStack Query client; IDB-backed persistence via `idb-keyval`. `main.tsx` excludes `user-collection` keys from IDB persistence (per-user data must not outlive the session on a shared browser) |

**Key TanStack cache keys:**
- `["listing-catalog-status"]` — catalog ingest status
- `["pokemon-dashboard-hot-ids"]` — ordered list of hot mover card IDs from `dashboard_hot_movers`
- `["pokemon-dashboard-hot-cards-v2", ids]` — card rows for hot movers fetched from `pokemon_card_images` directly (NOT the view — view delta columns are null for these cards; deltas come from `hot-deltas` instead)
- `["pokemon-dashboard-hot-deltas"]` — delta cents + sign from `dashboard_hot_movers` keyed by card ID (view columns are null for these cards; use this instead)
- `["pokemon-dashboard-hot-ingest-dates"]` — latest two ingest timestamps via `list_recent_tcgplayer_ingest_dates()` RPC; shown in Hot 24 heading
- `["card-detail-identity", id]` — card row (prefetched on hover)
- `["card-detail-sold-comps", id]` — sold comps for card (prefetched on hover)
- `["user-collection", userId]` — the user's whole collection as a `cardId::finish → qty` map. The userId in the key is mandatory (cache persists to IDB); additionally excluded from persistence in `main.tsx`
- `["billing-subscription", userId]` — the user's `billing_subscriptions` row. Excluded from IDB persistence (must not outlive the session)

---

## Non-Negotiable Invariants

1. **Single writer:** `market-sold-comps-queue-worker` is the ONLY code that writes `market_sold_comps`, `market_sold_comp_snapshots`, and `pokemon_card_market_refresh` (sold path). Enforced at runtime by the `market_sold_worker_lock` claim table (`claim_sold_comps_worker_lock()` / `release_sold_comps_worker_lock()`, TTL 240 s). The old advisory-lock wrapper was a no-op (xact-scoped) and was dropped in `20260610120000`.

2. **No user-triggered sold refresh:** The React app is read-only for sold comps. No buttons, no on-mount fetches, no refresh. Realtime only.

3. **pg_cron scheduling only:** Never add `.github/workflows/*.yml` cron files for ingest or scheduling. All recurring work runs in pg_cron via migrations. Secrets in Vault; `private.cron_post()` handles HTTP calls.

4. **Finish tri-sync:** `tcgplayerActiveFinishes()` logic exists in three places that must always agree:
   - SQL: `public.tcgplayer_active_finishes()` in migrations
   - Edge: `supabase/functions/_shared/listing/tcg_finish_scope.ts`
   - Frontend: `listing-admin/src/tcgFinishScope.ts`

5. **Hot 24 gate:** Only cards in `dashboard_hot_movers` (top-24) are auto-enqueued for sold refresh. Non-hot-mover backfill requires `market_sold_force_enqueue()` via psql (service_role only).

6. **Do not recreate deleted paths:** `market-sold-comps-ingest`, `market-sold-comps-card-fetch` (sold variant), `market-sold-comps-hot-refresh` are permanently deleted. The queue worker replaced them.

7. **CLAUDE.md stays current:** Update this file in the same change as any feature addition or subsystem modification (see `.cursor/rules/claude-md-maintenance.mdc`).

---

## pg_cron Schedules

| Job | Schedule | Target | Migration |
|-----|----------|--------|-----------|
| `sold-comps-queue-worker` | `*/10 * * * *` | `market-sold-comps-queue-worker` | `20260512020000_pg_cron_setup.sql` |
| `sold-comps-enqueue-due` | `*/30 * * * *` | `SELECT market_sold_enqueue_due()` | `20260512020000_pg_cron_setup.sql` |
| `tcgcsv-catalog-ingest` | `20 0,6 * * *` (00:20 + 06:20 UTC) | `tcgcsv-catalog-scheduled-ingest` | `20260622031000_tcgcsv_catalog_ingest_twice_daily.sql` |
| `tcgcsv-catalog-retry-failed` | `20 2,8,14,20 * * *` | `tcgcsv-catalog-retry-failed` | `20260512020000_pg_cron_setup.sql` |
| `market-comps-weekly-ingest` | `0 3 * * 0` (Sundays) | `market-comps-scheduled-ingest` | `20260512020000_pg_cron_setup.sql` |
| `tcgplayer-snapshots-prune` | `50 */6 * * *` | `prune_tcgplayer_price_snapshots(48)` | `20260606120000_prune_tcgplayer_price_snapshots.sql` |
| `market-rss-observations-prune` | `15 1 * * *` (daily) | `prune_market_rss_active_observations(30)` | `20260607041448_prune_market_rss_active_observations.sql` |
| `market_comps_ingest_every_minute` | `*/10 * * * *` | `market-comps-ingest` (BIN crawl) | `20260607040920_reduce_market_comps_ingest_frequency.sql` |
| `sold-comps-requeue-dead-letters` | `40 4 * * *` (daily) | `market_sold_requeue_dead_letters(200)` | `20260610130000_sold_comps_dead_letter_recovery.sql` |
| `market-sold-fetch-log-prune` | `25 1 * * *` (daily) | prune `market_sold_fetch_log` to 30 days | `20260610140000_sold_comps_schema_adoption_fetch_log.sql` |
| `market-observed-detect-disappearances` | `*/30 * * * *` | `market_observed_detect_disappearances()` | `20260610160000_observed_sales.sql` |
| `market-observed-qty-poll` | `15 7,19 * * *` (2x/day) | `market-observed-qty-poll` (Browse getItem) | `20260610160000_observed_sales.sql` |
| `market-listing-qty-obs-prune` | `35 1 * * *` (daily) | prune qty observations to 90 days | `20260610160000_observed_sales.sql` |
| `sold-comps-background-sweep` | `*/30 * * * *` | `market_sold_sweep_background(10, 0)` — observed-servable cards | `20260610180000_ppt_miss_cache_and_tranche_cadence.sql` |
| `sold-comps-ppt-tranche` | `45 * * * *` (hourly) | `market_sold_sweep_background(0, 1)` — PPT tranche, primary finish | `20260610180000_ppt_miss_cache_and_tranche_cadence.sql` |
| `catalog-ingest-lock-watchdog` | `10 * * * *` (hourly) | `reset_stale_catalog_ingest_lock(120)` — clears `tcgcsv_ingest_running` if stuck > 2 h | `20260614000000_catalog_ingest_lock_watchdog.sql` |
| `catalog-finalize-safety-net` | `*/30 * * * *` | `maybe_finalize_catalog_generation()` — fires `finalize` if all groups processed today but hot movers not yet updated | `20260620015439_catalog_finalize_safety_net.sql` |
| `ingest-run-log-prune` | `10 2 * * *` (daily) | prune `ingest_run_log` to 30 days | `20260622030000_ingest_run_log.sql` |

Vault secrets: `listing_cron_secret`, `supabase_functions_base_url`.

---

## Environment Variables

**listing-admin** (`listing-admin/.env`, from `.env.example`):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

**Edge Functions** (see `supabase/edge-secrets.env.example`):
- `EBAY_APP_ID` — required for BIN and sold comps
- `EBAY_CERT_ID` — required for Browse API (BIN) and Browse fallback for sold comps
- `EBAY_FINDING_PROXY_URL` — Railway proxy URL (`https://card-garage.up.railway.app`); enables real Finding API sold data. Omit to fall back to Browse API active-listing median.
- `EBAY_FINDING_PROXY_SECRET` — shared secret matching `PROXY_SECRET` env var on the Railway service
- `LISTING_CRON_SECRET` — auth for cron + CLI calls
- `MARKET_SOLD_COMPS_BATCH_SIZE` — default 4, clamp [1,20]
- `MARKET_SOLD_COMPS_SEARCH_DELAY_MS` — inter-call spacing, default 3000
- `MARKET_SOLD_COMPS_TIME_BUDGET_MS` — worker wall-clock budget, default 100000, clamp [10s, 140s]
- `POKEMONPRICETRACKER_API_KEY` — enables the PPT sold-data fallback (free tier 100 credits/day); integration is inert without it
- `STRIPE_SECRET_KEY` — Stripe server-side API key (test or live); required for all three Stripe edge functions
- `STRIPE_WEBHOOK_SECRET` — signing secret for `stripe-webhook`; get from Stripe Dashboard after registering the webhook endpoint
- `STRIPE_SELLER_PRO_MONTHLY_PRICE_ID` — Stripe Price ID for Seller Pro $12/mo; required for `stripe-create-checkout`
- `STRIPE_COLLECTOR_PRO_MONTHLY_PRICE_ID` / `STRIPE_COLLECTOR_SELLER_MONTHLY_PRICE_ID` / `STRIPE_SHOP_MONTHLY_PRICE_ID` — future tier Price IDs (create now, wire gating in MVP-03+)
- `STRIPE_TRIAL_DAYS` — days of free trial on new subscriptions (default 14; set 0 to skip trial)
- `PUBLIC_APP_URL` — public URL of listing-admin (used for Checkout success/cancel redirect defaults)
- `MARKET_OBSERVED_QTY_BATCH` — listings per qty-poll run, default 40, clamp [1,150]
- `MARKET_SOLD_COMPS_MAX_ATTEMPTS` — default 5
- `MARKET_SOLD_COMPS_FINDING_LIMIT` — default 100
- `POKEMON_CARD_IMAGES_GROUPS_PER_RUN` — default 500 (entire catalog in one call; override to lower for debugging)
- `MARKET_COMPS_CARD_COOLDOWN_MINUTES` — BIN fetch cooldown
- `EDGE_FUNCTIONS_MAINTENANCE` — set `true` to return 503 from all functions

---

## Quick Start

```bash
# 1. Supabase project
supabase link
supabase db push  # applies all migrations

# 2. Deploy Edge Functions
supabase functions deploy market-sold-comps-queue-worker
supabase functions deploy market-comps-ingest
supabase functions deploy market-comps-card-fetch
supabase functions deploy market-comps-scheduled-ingest
supabase functions deploy pokemon-card-images-ingest
supabase functions deploy tcgcsv-catalog-scheduled-ingest
supabase functions deploy tcgcsv-catalog-retry-failed

# 3. Set secrets (see supabase/edge-secrets.env.example)

# 4. Run listing-admin
cp .env.example listing-admin/.env   # fill in VITE_SUPABASE_URL + ANON_KEY
cd listing-admin && npm install && npm run dev

# 5. Tests
npm test                              # root Jest (shared logic)
cd listing-admin && npm run test:run  # Vitest
```

---

## Where to Start for Different Work

| Task | Start here |
|------|-----------|
| Auth / sign-up UI | `listing-admin/src/App.tsx`, `AuthPage.tsx`, migrations for new tables |
| Billing / subscription | `listing-admin/src/BillingPage.tsx`, `supabase/functions/stripe-webhook/`, `supabase/migrations/20260624120000_stripe_billing.sql` |
| Sold comps / queue / budget / proxy | `supabase/functions/market-sold-comps-queue-worker/`, `ebay-finding-proxy/`, `.cursor/rules/ebay-sold-comps.mdc` |
| BIN / active comps | `supabase/functions/market-comps-ingest/`, `market-comps-card-fetch/` |
| TCGplayer catalog sync | `supabase/functions/pokemon-card-images-ingest/` |
| Catalog grid / filters / Hot 24 widget | `listing-admin/src/PokemonDashboard.tsx`, `pokemonDashboardGridFetch.ts` |
| Card detail page | `listing-admin/src/CardDetailPage.tsx` |
| Database schema | `supabase/migrations/` (newest file first) |
| Finish logic (Normal/Holo/RH) | `listing-admin/src/tcgFinishScope.ts` + `_shared/listing/tcg_finish_scope.ts` — update both |
| Collections (owned quantities) | `listing-admin/src/useCollection.ts`, `CollectionQuantityStepper.tsx`, migration `20260611090000_user_collections.sql` |
| Alerts / scanner | User stories in `Market Research/user-stories/` first |
| Strategy / roadmap | `Market Research/PLATFORM_OVERVIEW.md` |

---

## Ops Runbook (Quick Reference)

| Problem | Fix |
|---------|-----|
| `ingest_running` stuck true | Auto-cleared within 2 h by `catalog-ingest-lock-watchdog` pg_cron job, or on the next orchestrator fire via self-heal. For immediate manual fix: `SELECT public.set_listing_catalog_ingest_running(false);` |
| "Catalog generation: unknown" in UI | `listing_catalog_meta` RLS is blocking the `listing_catalog_status()` RPC (function uses `security invoker`). Verify the authenticated SELECT policy exists: `SELECT policyname FROM pg_policies WHERE tablename = 'listing_catalog_meta';` — if missing, apply migration `20260608000000`. |
| Hot 24 widget not showing / `dashboard_hot_movers` empty | Check status: `SELECT * FROM catalog_finalize_status();` — if `needs_finalize = true`, run `SELECT public.force_catalog_finalize();` (clears stuck lock + runs finalize in one call). The `catalog-finalize-safety-net` pg_cron fires every 30 min and will also recover automatically once all groups are done for today; failed safety-net attempts are now logged to `ingest_run_log` as `catalog-finalize / safety_net / ok=false`. Hot movers only populates when cards have ≥2 price snapshots at different timestamps with a measurable delta. Also verify `dashboard_hot_movers` has an authenticated SELECT RLS policy (added in `20260607213126`). |
| Hot 24 delta/price shows "—" | Delta columns on `pokemon_card_images_with_market_activity` are null for hot mover cards — the UI correctly reads deltas from `dashboard_hot_movers` directly via the `pokemon-dashboard-hot-deltas` cache key. If still blank, check `dashboard_hot_movers.tcgplayer_card_max_abs_price_delta_cents` is populated. Cards with a null `tcgplayer_price_cents` are excluded from hot movers by the finalize function (they have historical deltas but no current price). |
| Sold comps reverting to Browse API fallback | Check `EBAY_FINDING_PROXY_URL` + `EBAY_FINDING_PROXY_SECRET` are set in Supabase secrets. Verify proxy is up: `curl https://card-garage.up.railway.app/health` → `ok`. Check Edge Function logs for `[finding_proxy_error]` lines. |
| Sold comps stale / dead letters full of `finding_proxy_error:503` | Expected while the decommissioned Finding API 503s (see `SOLD_COMPS_RELIABILITY_PLAN.md`). Stored values are protected by no-overwrite semantics; freshness returns when a real source (PriceCharting / Marketplace Insights) lands. Check rare success windows: `select max(ingested_at) from market_sold_comp_snapshots where sample_size > 0;` |
| Dead-lettered sold items | Auto-resurrected daily with decay (`market_sold_requeue_dead_letters()`, max 3 tries). For an immediate retry: `select public.market_sold_requeue_dead_letters(200);` or `market_sold_force_enqueue()` per card |
| Sold worker health | `select * from market_sold_fetch_health;` — runs/processed/empties/errors over trailing 24 h |
| Budget exhausted | Update `daily_cap` on today's `ebay_finding_budget` row |
| 504 / WORKER_LIMIT on queue worker | Lower `MARKET_SOLD_COMPS_BATCH_SIZE`, raise `MARKET_SOLD_COMPS_SEARCH_DELAY_MS` |
| Cron HTTP failures | Query `public.cron_http_errors` or `public.cron_recent_failures` |
| Ingest run health (catalog + finalize) | `select function_name, ran_at, ok, done, items_processed, items_failed, error_summary from ingest_run_log order by ran_at desc limit 20;` — shows both `pokemon-card-images-ingest` and `catalog-finalize` rows. `ok=false` or `items_failed > 0` with a non-null `error_summary` is the signal. Check `meta` for `total_groups` vs `items_processed` to spot incomplete runs. |
| TCGplayer group failures | Query `tcgcsv_ingest_failed_groups`; trigger `tcgcsv-catalog-retry-failed` |
| eBay OAuth lost after DB reset | Users must reconnect eBay in listing-admin; rows in `lp_ebay_accounts` were truncated |
| Disk IO budget exhausted | Run `SELECT public.prune_tcgplayer_price_snapshots(48);` and `SELECT public.prune_market_rss_active_observations(30);` immediately. Verify `tcgplayer-snapshots-prune` and `market-rss-observations-prune` pg_cron jobs are active. |

---

## Subsystem Deep-Dives

For more detail on specific subsystems, read the relevant cursor rule after this file:

- **Sold comps (Finding API, queue, pg_cron, Realtime):** `.cursor/rules/ebay-sold-comps.mdc`
- **Market Research docs and user story conventions:** `.cursor/rules/market-research-docs.mdc`
- **Platform invariants and built vs roadmap:** `Market Research/PLATFORM_OVERVIEW.md`

---

## Maintenance

**This file must be updated in the same PR/commit as:**
- Any new Edge Function that reads or writes market/catalog data
- Any migration that adds or changes a table, view, RPC, or pg_cron schedule
- Any change to a non-negotiable invariant
- Any new environment variable introduced to an Edge Function
- Any Frontend route or major component added
- Any change to the finish tri-sync logic
- Any subsystem that moves from "not built" to "shipped"

See `.cursor/rules/claude-md-maintenance.mdc` for the full rule.
