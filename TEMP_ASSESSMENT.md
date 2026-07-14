# TEMP — Production-Readiness Assessment (audit of 2026-07-14)

> Companion to `TEMP.md` (the remediation plan). This is the full audit writeup the plan
> was derived from — kept for context so the implementing agent understands *why* each
> plan item exists. Delete alongside `TEMP.md` when remediation is complete.
>
> Audit scope: security surfaces (Stripe, edge-function auth, RLS, public pages), the
> ingest/queue backend, the frontend including the then-uncommitted working-tree diff
> (CSV import, SetCompletionPage, CardImage, price-paid popover), config, CI, and both
> test suites. Baseline at audit time: root Jest 133 tests green, listing-admin Vitest
> 131 tests green, `tsc -b` clean.

## Overall verdict

**Strong beta, not yet a hardened production system.** The operational backbone — ingest
pipelines, queue worker, data-health digest, RLS design, migrations discipline — is
genuinely mature. What holds it back: billing edge cases that will bite once real money
flows, two scale bugs that silently corrupt data as the user base grows, an abuse vector
on the eBay fetch path, and a batch of correctness bugs in the uncommitted CSV-import/lots
work. None are architectural — all fixable in place.

---

## Critical / high-severity issues

### 1. Stripe webhook idempotency check is dead code — `supabase/functions/stripe-webhook/index.ts:75-84`
The duplicate-event guard inserts the event ID and checks `count === 0`. On a duplicate
primary key, PostgREST returns an **error** (409, code `23505`) with `count: null`, not
`count: 0` — the duplicate branch never fires, the error is silently discarded, and every
replayed/duplicate Stripe event is fully reprocessed. Related gaps:
- No `event.created` ordering check — an out-of-order `customer.subscription.updated`
  (Stripe explicitly does not guarantee ordering) can overwrite newer state with older
  state, e.g. resurrect a `canceled` subscription to `active`.
- Insert errors of *any* kind are swallowed, so the events table provides no guarantee
  at all right now.

### 2. Checkout takes caller-controlled `price_id` and redirect URLs — `stripe-create-checkout/index.ts:53-56`
Any authenticated user can pass **any Price ID in the Stripe account** (test/legacy/promo
included), and the webhook's `tierForPriceId()` maps unknown prices to `seller_pro` **as
its default** — an unintended price still lands the top paid tier. `success_url`/
`cancel_url` are also caller-controlled → open redirect through Stripe checkout. Today
tier gating is a stub so blast radius is limited, but this must be fixed before MVP-03
gating ships. Also: `trial_period_days: 14` is granted unconditionally — cancel-and-
resubscribe trial farming is possible.

### 3. `portfolio-snapshot` silently truncates at 1,000 rows — `portfolio-snapshot/index.ts:125-137`
The daily snapshot reads **all users'** `user_collection_cards` and `user_graded_cards`
in single unpaginated selects; PostgREST caps responses at `max_rows` (1,000). The
frontend hook paginates; this Edge function does not. Past 1,000 total collection rows
across all users (one power user can do it alone), every user's historical portfolio
value silently undercounts — and `portfolio_value_snapshots` is the permanent record, so
corruption sticks. The graded-summaries lookup batches card IDs at 300 but can return
>1,000 rows per batch (many grades per card). Any single query error 500s the whole run
and pg_cron won't retry until the next day. With public sign-up shipped, this is a
now-problem.

### 4. Any signed-in user can bypass the BIN-fetch cooldown — `market-comps-card-fetch/index.ts:98,122`
The request body's `force: true` skips the cooldown entirely, and the user-JWT auth path
has no per-user rate limit and no budget gate (unlike the sold-comps path's token
buckets). Any free account can hammer the eBay Browse API through the app's credentials —
risking eBay rate limits/app standing, an existential dependency for this product.

### 5. Price alerts look shipped but deliver nothing — `alert-dispatcher/index.ts:115-145`
The dispatcher evaluates correctly, then `console.log`s and calls
`mark_alerts_triggered`. Documented as a stub, but: the UI lets users create
sold-threshold, hot-mover, and graded alerts with no indication they'll never be
notified — and because triggering + the 24h debounce run anyway, every alert that "fires"
during the stub era is consumed and won't re-fire when email ships.

### 6. Lot writes can silently diverge from owned quantities — `listing-admin/src/useCollectionLots.ts:68-81,112-125`
`addCollectionLot()` and the delete mutation insert/delete the lot row, then fire the
quantity-adjust RPC **without checking the RPC's error** (supabase-js returns errors, it
doesn't throw). A failed RPC leaves a lot with no matching quantity (or vice versa), the
caller reports success, and P&L/valuation drift from owned counts with no signal. The
two-step write is also non-atomic — strongest candidate in the codebase for a single
transactional SQL RPC. The path is load-bearing: CSV importer, price-paid popover,
SetCompletionPage, and CardDetailPage all funnel through it.

---

## Medium-severity issues

**CSV import (uncommitted at audit time — newest, least-baked code):**
- **Silent price corruption:** `parsePriceCents` strips `$` but not commas —
  `parseFloat("1,234.56")` is `1`, so `$1,234.56` imports as **$1.00** with no error
  (`csvImport/parseCollectionCsv.ts:25-31`). Same class: `parseInt("3.7")` quietly
  imports quantity 3.
- **Double-import footgun:** after a successful import the preview rows stay and the
  Import button re-enables — a second click re-adds every quantity. The "N row(s)
  failed — try again" message invites re-importing rows that *succeeded*
  (`CollectionCsvImportModal.tsx:153-169`).
- **Sealed matcher false negatives:** `matchSealedCsvRow` fetches 50 rows by name then
  filters to sealed client-side — a common name can fill all 50 slots with singles and
  report "not found" (`csvImport/matchCsvRowToCard.ts:54-63`).
- **Unsanitized ilike input:** the matchers interpolate raw CSV text into `.ilike()`
  patterns. `ilikeContainsPattern()` already exists in `pokemonDashboardGridFetch.ts:216`
  but isn't used here — `%`/`_`/`,` in names mismatch or break PostgREST filter parsing.
- One catalog query per CSV row, sequentially — a 500-row import is 500 round trips
  before the preview appears (perf polish, deferred).

**CI / process:**
- **No CI runs tests or build.** `.github/workflows/` contains only `schema-drift.yml`.
  CLAUDE.md claims "GitHub Actions — build/test" but it doesn't exist. Both suites run
  in under 4 seconds — cheap to add, high value.
- **CLAUDE.md drift (invariant #7):** the doc describes the stepper's price button as a
  full-width bordered "Update quantity with price" button; the code renders a square `$`
  icon button (`CollectionQuantityStepper.tsx:233`).

**Auth:**
- **No password-reset flow anywhere** (`AuthPage.tsx` has no `resetPasswordForEmail`).
  Magic link is a de facto workaround, but password users get no "forgot password"
  affordance.
- `config.toml`: `minimum_password_length = 6`, no complexity requirements, MFA disabled,
  `[auth.email] enable_confirmations = false` — contradicting CLAUDE.md's "both require
  email confirmation." Local config doesn't drive prod; verify hosted dashboard settings
  (confirmations on, leaked-password protection on, min length ≥ 8) and align the file.

**Backend details:**
- Queue worker **proceeds without the single-writer lock when the lock RPC errors**
  (`market-sold-comps-queue-worker/index.ts:126-129`, deliberate per comment). Two
  concurrent invocations both hitting a transient RPC error can double-write
  `market_sold_comps` — a documented weakening of invariant #1. Failing closed for one
  10-minute tick is the better trade.
- `tierForPriceId()` builds its map with `?? ""` keys — if any tier env var is unset
  *and* a subscription has no line items, `priceId ""` maps to whichever unset tier was
  defined last (e.g. `shop`). Obscure but a future mystery billing bug.
- Public-pages rate limiting is per-instance in-memory (self-acknowledged best-effort) —
  acceptable only if a CDN/WAF actually fronts it in prod.
- `tcgplayer_price_snapshots` unbounded growth (~3MB/day, largest table) — documented
  open decision, but at free-tier disk limits it becomes an outage, not a line item.

---

## Low-severity / hygiene

- `chicago-hotels-aug-2026.md` (personal travel doc) untracked in the repo root;
  `.history/` holds ~6 timestamped copies of old `.env` files. Both gitignored, but the
  `.env` copies mean real secrets exist in multiple stale files on disk — delete, and
  rotate anything predating `.gitignore` coverage.
- **Component size:** `PokemonDashboard.tsx` 2,762 lines, `CardDetailPage.tsx` 1,699,
  `styles.css` 4,637. The dashboard is past the point where every change carries
  regression risk; the `CardPricingPanel` extraction is the model to follow.
- The CSV modal closes on overlay click mid-import (import continues invisibly).
- The webhook's `sub.current_period_end` access depends on the pinned
  `apiVersion: "2024-06-20"` — Stripe moved that field to line items in 2025 API
  versions; fields are `as`-cast so TypeScript won't catch a bump.

---

## What's genuinely production-grade

- **Operational observability is exceptional for this stage:** daily data-health digest
  with zero-write sentinels, cron HTTP response monitoring (catches deployed-but-broken
  functions in 5 minutes), dead-letter machinery with resurrection ladders, write-guard
  rejection logging, calibration views backtesting inference confidence against ground
  truth.
- **RLS design is careful and consistent:** owner-only policies, the composite-FK trick
  against collection-owner spoofing, security-invoker views, operator gating with a
  documented no-fallback exception in `review_sold_comp()`. `collection_adjust_quantity`
  is a textbook atomic delta upsert.
- **Data-pipeline defensiveness:** strict payload validation with fail-closed semantics,
  run-level plausibility gates, no-overwrite semantics on throttles, change-only snapshot
  writes, source-chain write guards. Built to keep yesterday's good data over today's bad
  data — the right instinct for a pricing product.
- **Edge-function auth is consistently enforced in code** (correct, given
  `verify_jwt = false` everywhere), and repo secrets hygiene is good — no keys committed,
  sane `.env.example`s, deliberate non-`VITE_` prefixing of test credentials.
- **Tests are real and green:** pure-function coverage on the guards/parsers that matter
  most, plus opt-in DB integration tests that already caught a real bug (the alert CHECK
  constraint NULL gap, migration 20260712000000).

---

## Bottom line

| Area | Readiness |
|---|---|
| Data pipeline / ingest / sold comps | **Production-ready** — mature, monitored, fail-closed |
| Database schema, RLS, migrations | **Production-ready** — minor doc drift only |
| Billing | **Not ready** — webhook idempotency/ordering and price-ID allowlisting must precede real revenue |
| Alerts | **Not ready** — evaluation works, delivery doesn't exist |
| Portfolio history | **At risk** — 1,000-row truncation silently corrupts history as sign-ups grow |
| CSV import & lots (uncommitted) | **Not ready to commit** — price-comma bug, double-import, unchecked RPC errors |
| Auth | **Nearly ready** — needs password reset + prod-settings verification |
| Process | **Gap** — add a build/test CI workflow; suites are fast and green |

Priority order if fixing by severity (highest first): (1) webhook idempotency + price
allowlist, (2) portfolio-snapshot pagination, (3) the `force` cooldown bypass,
(4) checked/atomic lot writes, (5) CSV price parser + double-import guard before
committing that work, (6) a test-running CI workflow. The remediation plan in `TEMP.md`
executes these lowest-severity-first per the operator's instruction.
