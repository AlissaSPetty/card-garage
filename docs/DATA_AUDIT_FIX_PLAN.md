# Data audit (2026-09-27) — fix plan

## Why this plan exists

On 2026-09-27 the operator asked for an honest read on the shape of Card Garage's
data: how much the prices can be trusted, whether every source is still flowing, and
whether it is production-ready. A read-only audit of prod (`hfkjjzgueqljzosatjhd`,
queried via the Supabase Management API) plus a live render of app.cardgarage.io
found that **the pipelines are healthy but the sold-price layer is not yet
trustworthy enough to sell on.** The TCGplayer catalog is solid (~9/10). Sold comps
are medium confidence (~5/10). `/deals` is low confidence (~4/10), because many of its
"deals" are deals only against an inflated comp. Overall confidence is ~6/10. Every job
runs, nothing is dead-lettered, and migrations match the repo. The problems are
**accuracy**:
- one vendor (PokemonPriceTracker) reads ~2× high on cheap cards;
- another (PriceCharting) has hundreds of wrong-card matches, including matches to
  Yu-Gi-Oh, Marvel and Nintendo DS products;
- the sold-comp refresh can't keep every source fresh at current capacity;
- the health digest has been unhealthy daily since 2026-09-09, partly on a false alarm.

This file is the work queue for fixing that. It is written for agents who were not in
the audit session. Every finding carries the numbers and the query that produced it,
so you can re-check instead of re-litigating. **The goal is that a price the app shows
as "sold" or a listing it calls a "deal" is one a collector could rely on.** The
expectation is small, reviewable PRs, each with its own measured before/after.
Delete this file (or move it to `docs/decisions/`) once every PR below is closed.

---

## Rules for every agent working from this plan (read before starting ANY PR)

1. **Ask the operator how to run the PR — every time, for every PR.** Several agents
   work this plan in parallel, and the operator decides per PR. Before you edit
   anything, ask:
   > "PR N (<title>): run it as **(a) Agent-Teams** (I lead, delegate to an IC agent,
   > verify, and pause for landing decisions) or **(b) handle it directly** in this
   > session?"

   Wait for the answer. A previous PR's choice does not carry over.
2. **Then ask the PR's decision gates** (listed in each PR as "Decision gates — ask
   before coding"). Each has a recommendation. If the operator says "go with the
   recommendation", record that in the PR description.
3. **Add your own block to `AGENT_STATUS.md`** (named `data-audit-pr<N>-<slug>`),
   keep `Updated:` current, and set it `done` when you finish. Also tick the PR's
   line in the `data-audit-09-27` umbrella block.
4. **Branch from `main`, one branch per PR** (`data-audit/pr<N>-<slug>`). Never push to
   `main`. Never run `supabase db push` or `supabase secrets set`. Migrations reach
   prod only when the operator applies them after review.
5. **Use your reserved migration number** (below). Nothing past `20261072000000`
   existed on any branch when this plan was written. If yours is taken by the time you
   start, take the next free number and note it in `AGENT_STATUS.md`.

   | PR | Reserved migration |
   |---|---|
   | PR 1 | `20261073000000` |
   | PR 2 | `20261074000000` (alerts gate — used) |
   | PR 4 | `20261075000000` |
   | PR 5 | `20261076000000` |
   | PR 6 | `20261077000000` |
   | PR 7 | `20261078000000` |
   | PR 8 | `20261079000000` (added 2026-10-11) |

6. **Prod is read-only for you.** Measure with SELECTs only:
   ```sh
   supabase db query --linked --project-ref hfkjjzgueqljzosatjhd "<select …>"
   ```
   Never run DML/DDL this way — it executes directly against prod.
7. **Invariant #7:** update `CLAUDE.md` (the relevant "Where to Start" row), the
   relevant `docs/*.md`, and `docs/COMPLETED_FEATURES.md` in the same PR. Several
   CLAUDE.md sentences this plan contradicts are called out per PR. Update them, don't
   leave them stale.
8. **Re-measure before you build.** All numbers below are from 2026-09-28 ~02:45 UTC.
   Data moves daily. If a finding no longer reproduces, say so in the PR and stop.

---

## Snapshot: what the audit measured (2026-09-28 ~02:45 UTC)

| Area | Measurement | Read |
|---|---|---|
| Catalog | 32,859 rows, last update ~2 h before audit, 6,037 snapshots/24 h, 1,384 unpriced (4.2%) | Healthy |
| Cron | 49 active jobs, 0 failed runs in 48 h, 0 dead letters, migrations in sync (`20261072000000`) | Healthy |
| Sold comps by source | PriceCharting 6,576 (0 stale) · PPT 5,055 (862 stale >21 d) · browse_estimate 4,132 (3,147 stale, 76%) · observed 74 · empty placeholders 11,024 | Mixed |
| Sold-comp worker | Exactly 2,592 processed/day = 18 × 144 runs → pinned at capacity; 1 `time_budget_hit` | Saturated |
| Queue | 2,485 ready at priority 30 (PriceCharting daily enqueuer), oldest 46 h; nothing else backlogged | PC starved |
| Outliers | 254 (9/9) → ~1,450 today, 0 acknowledged. By source: PC 1,177 · PPT 197 · browse 77 · observed 1 | Growing fast |
| Deals | 2,362 rows (PPT 1,738 · PC 607 · observed 17). **Only 1,132 are ≥20% under the TCGplayer market too.** 610 PPT deals have a BIN ≥ the TCGplayer market for that finish | Inflated |
| Deal coverage | 86% (9/9) → 66% (9/27); 14,424 eligible, 9,507 BIN-fresh; BIN crawl ~740 cards/day | Sliding |
| Health digest | Unhealthy every day since 9/9. Today: `outlier_growth`, `catalog_failed_groups` (MEE 24461), `suspicious_release_dates` (false positive) | Noisy |
| Real use | 5 auth users (3 `seller_pro`, 2 free); 1 portfolio snapshot/day | Pre-launch |

Trusted-price coverage: of the 10,933 cards priced ≥ $5, 7,680 (70%) have a fresh
real-sold comp (≤21 d). **Only 4,805 (44%) have one that lands within 0.5–2× of the
TCGplayer price.**

## Already done (ops step 0 — no PR)

Both changes were made by the operator on 2026-09-28 and verified by hashing the
secret values (`supabase secrets list` returns SHA-256 digests):

- **`MARKET_SOLD_COMPS_BATCH_SIZE` 18 → 22** (03:04 UTC). This is the Stage-3 step
  that `20261072000000` asked for; the code ceiling of 22 was already deployed.
  Capacity goes from 2,592 to ~3,168 jobs/day.
- **`LIVE_APP_URL=https://app.cardgarage.io`** (03:06 UTC). This value was **missing**
  after `a284e7d` (2026-09-17) switched `_shared/app_url.ts` from `PUBLIC_APP_URL` to
  `DEV_APP_URL`/`LIVE_APP_URL`. Until it was set:
  - `collection-invite` sat in stub mode, so no binder invite email ever sent;
  - `alert-dispatcher` sent emails with empty links;
  - `stripe-create-checkout` / `stripe-create-portal` defaulted to
    `http://localhost:3000`. That one is moot for now, because no Stripe secrets are
    set in prod.

  The unread Edge secret `PUBLIC_APP_URL` was deleted by the operator the same day, and
  the docs were updated to name `LIVE_APP_URL`/`DEV_APP_URL`.

**Follow-up checks, owned by whoever picks up PR 6** (or any agent, read-only):

- `select time_budget_hits, processed from market_sold_fetch_health;` —
  `time_budget_hits` must stay 0 over 24 h. If it doesn't, tell the operator to drop
  the secret back to 18.
- Confirm a binder invite actually sends: the `collection-invite` logs should show no
  `stub mode` line for a new invite.
- Watch for eBay rate-limit errors (HTTP 429) now that the sold worker makes ~576
  more Browse calls/day. See PR 7 step 1.

---

## Operator decisions log

Record every answer to a decision gate here, with the date, so parallel agents don't
re-ask. The execution-mode question, (a) Agent-Teams or (b) direct, is **never**
recorded here: it is asked fresh for every PR.

- **2026-09-28, PR 4, gates 1 and 2:** approved. Every PriceCharting comp above the
  gross threshold (> 8× the TCGplayer price) is **deleted**, including the ones with
  zero match-quality flags. That was 342 rows at audit time; re-measure before
  writing the migration. Negative-cache the mapping in the same migration, so the
  next pass can't re-store the value. Still open: whether the 128 non-Pokémon
  mappings under 8× are also cleaned up (recommended: yes), and gate 3 (whether the
  operator reviews the list first; they approved deletion, so a list in the PR
  description is enough).
- **2026-09-28, PR 2, gates 1 and 2:** do **all three**:
  1. show cheap, inflated PPT comps as low confidence / "under review" at **any** sale
     count (display);
  2. cap them at the TCGplayer price in `blendUnitValueCents()` **and** its
     `portfolio-snapshot` Edge mirror;
  3. stop them firing sold-threshold alerts (`due_sold_threshold_alerts()`, migration
     `20261074000000`).

  The existing thin-sample (< 3 sales) degrade to "Low" stays. Gate 3 (the exact
  $20 / 2× cut-offs) is set from the step-1 diagnosis; report the chosen values to the
  operator before coding.
- **2026-09-28, PR 4, non-Pokémon mappings:** option (a). Delete the comps (and
  negative-cache the mappings) for **all** mappings whose `console_name` is not a
  Pokémon product, at any ratio, and add a matcher guard that refuses them going
  forward. **Operator caveat: the app will eventually be TCG-agnostic** (other games'
  cards in the catalog). So write the guard as **"the matched product's game must
  equal the card's game"**, not a hard-coded `^Pokemon` check buried in the extractor:
  - one clearly named function (e.g. `priceChartingGameMatches(consoleName, expectedGame)`);
  - the expected game supplied by the caller, today a single constant (`"pokemon"`)
    that a future per-card game field can replace;
  - the console-name → game prefix mapping kept in one place.

  The cleanup migration's selection can stay Pokémon-specific (it's a one-off), but
  its header must say so.
- **2026-09-28, PR 4, gate 3:** no pre-review. The agent writes the migration and puts
  the full list (card, PC product/console, PC price, TCG price, ratio, reason) in the
  PR description; the operator reviews it there before `supabase db push`.
  **PR 4: DONE — merged 2026-10-08 (PR #103, `c5c094d`), run as (a) Agent-Teams;
  migration applied and flags recomputed on prod the same day.** The ~36 gross comps
  on a self-contradictory TCG baseline were kept (20261017000000 precedent). A refused
  wrong-game match is negative-cached, not left re-searchable (the plan's Fix §1 was
  wrong on that point).
- **2026-09-28, PR 5, gate 1:** yes, add `pricecharting_calls_24h` (from
  `pricecharting_api_budget`) and `sold_queue_ready_by_priority` (a jsonb of
  priority → ready count + oldest age) in the same restate as the
  `suspicious_release_dates` fix. Metrics only, no new WARN.
- **2026-09-28, PR 5, gate 2:** MEE group 24461: **acknowledge** it in the admin
  failed-groups panel (operator action, no code). No price overrides.
- **2026-10-08, PR 5 started, run as (b) direct.** Re-measured: the false positive
  still reproduces (`ME06: Delta Reign`, every digest from 10-03 to 10-07; the bounded query returns 0).
  The MEE 24461 error text changed `8/16` → `9/16` on 10-06 and is still unacknowledged.
  An ack is pinned to that text, so it lapses if another energy moves. `pricecharting_api_budget`
  is bucketed by UTC day, so `pricecharting_calls_24h` reports **yesterday's complete UTC day**,
  with `pricecharting_daily_cap` alongside it.
  **PR 5: DONE — merged 2026-10-08 (PR #105, `a614fad`), run as (b) direct; migration
  `20261076000000` applied to prod before the merge.** Gate 2 (acknowledge MEE 24461) is
  done: the operator acknowledged it 2026-10-08 14:16Z. The first digest on the new function (10-08) had
  `suspicious_release_dates` = 0 and no `outlier_growth`.
- **2026-09-28, PR 6, gate 1:** keep the PriceCharting enqueuer **daily for now**. On
  **2026-10-01** (72 h after batch 22), measure: (1) whether the priority-30 backlog
  drained; (2) whether daily PC refreshes actually change the price. Determine whether
  an unchanged refresh writes a `market_sold_comp_snapshots` row before reading the
  change rate (41% of recorded PC updates moved > 5% — inconclusive). Then choose
  daily / every 3 days / weekly from the numbers. A follow-up reminder is scheduled for
  that date.
- **2026-10-08, PR 6 gates (all answered; supersedes the 2026-09-28 "daily for now"):**
  run as (a) Agent-Teams. Diagnosis: the 7–11 `time_budget_hits`/24 h are the :50
  worker run, filled by first-pass PriceCharting searches from the :45 tranche's
  unmapped cards — not PPT pacing. Decisions: (1) split the tranche into 4 × 25 at
  :05/:20/:35/:50; (2) PriceCharting enqueuer every **3 days** (missing or stale
  target comp, stalest first, no silent cap); (3) fix B: shorten the cold interval to
  21 d for cards with a priced comp; (4) fix C: yes; (5) cache PPT "empty" results with
  the miss-cache TTL (7 d / 2 d), unless graded is data. All five are in
  `20261077000000` + the Edge change. **PR 6: DONE — merged 2026-10-11 (PR #108,
  `81baf09`), run as (a) Agent-Teams; migration applied to prod before the merge.**
  Open follow-up (operator): whether graded-only cards get their own slower PPT
  cadence — the empty cache only saves ~100–150 credits/day because most empties carry
  graded data. PR 7 step 2 is unblocked; it should read `time_budget_hits` after 48 h
  before spending more eBay calls.
- **2026-10-11, PR 9 (bulk outlier-review tool), operator decisions:**
  1. **"Wrong match" for PriceCharting rows** = a new operator-only SECURITY DEFINER RPC
     over a capped list of (card, finish) pairs: negative-cache the mapping (id NULL,
     audit columns kept, a NULL row inserted if none), delete the card's PriceCharting
     snapshots, then the comp, and record `bad_data` with `review_sold_comp()`'s
     semantics. Non-PriceCharting pairs are skipped and reported. Direct
     `profiles.is_operator` check; invariant #9 grants as `review_sold_comp`.
  2. **Bulk `bad_data` / `confirmed_correct` for any source**, same cap, exactly
     `review_sold_comp()`'s semantics; bulk `confirmed_correct` refuses an empty list.
     No per-card source suppression for PPT/Browse in this PR.
     **Follow-up done 2026-10-26 (`20261082000000`):** PPT-only per-card source block
     (`sold_comp_source_blocks`) after measuring 50/149 PPT `bad_data` reviews re-acquired;
     Browse/observed did not re-acquire, so they are not blocked.
     **Inert since 2026-11-30 (workstream `ppt-graded-only`):** PPT stopped serving
     ungraded sales on 2026-10-14 and its sold leg was removed, so there is no PPT value
     left to block — the worker no longer reads the table. The table, its rows and
     `review_sold_comp()`'s write to it are left in place (DB-side cleanup is a follow-up).
  3. **Admin UI** in the existing outliers panel: filters (source, low/high side, the
     three PriceCharting flags, card set, reviewed/unreviewed), row checkboxes + "select
     all matching" capped at the RPC cap (and saying so), a preview stating counts by
     source before submit, then a confirm step; "Wrong match" only when every selected
     row is PriceCharting. Counts come from the server.
  4. **Bulk `confirmed_correct` is never the default and never offered unfiltered** —
     disabled until a filter is set and rows are explicitly selected (intended use:
     source = PPT + high side, the PR 2 cheap-inflated rows).
- **2026-10-11, PR 7 step 2 gates (run as (b) direct):** (1) do **both**: migration
  `20261078000000` moves `market-comps-deal-refresh` `*/6` → `*/4`, **and** the operator
  sets `MARKET_COMPS_MAX_SEARCHES` 2 → 6. Re-measurement found every crawl run stops at the
  per-run search cap (the secret's 2 is clamped to the code minimum of 3), so a run
  refreshes ~2 cards; cadence alone would give ~900 eligible/day vs ~1,120 needed. (2)
  coverage target **≥ 75%**, `deal_coverage_low` floor stays 55. eBay `buy.browse`
  re-read 2026-10-11: 1,220/5,000 ~22 h into the window (~1,330/day); projected
  ~3,000/day after both levers. Apply is held until the PR 6 settle check (≥ 2026-10-13).
- **2026-10-11, PR 8 (all recommendations approved), run as (a) Agent-Teams:**
  1. **Cleanup scope = rules A + B + C2 + C1n** (see PR 8 below), one migration
     (`20261079000000`), PR 4's order: negative-cache, then snapshots, then comps. The
     rejected candidates stay rejected: a variant-word rule over our names (48%
     precision) and "every low-side PC comp" (82–93%).
  2. **Matcher: prefer, then refuse.** Choose the search hit whose number and
     printing (or sealed scope) match the card; refuse (negative-cache) when none
     does. The wrong-game and token-overlap bars are not loosened.
  3. **Normalize the number comparison and recompute the flags** with
     `recompute-pricecharting-flags.ts --apply` after landing.
  4. **Deal gate:** the PriceCharting low-side exemption needs a live mapping with
     no `card_number_mismatch` / `console_name_mismatch`.
  5. **Bulk outlier-review tool** (negative-cache + delete) = a separate follow-up PR,
     sized after PR 8 lands. `review_sold_comp('bad_data')` does not stick for
     PriceCharting (the next refresh re-writes the value from the same mapping), so
     that tool must act on the mapping.
  6. **Recorded follow-up, NOT in PR 8:** tighten the token-overlap bar so a
     digit-only token cannot satisfy it.
- **2026-09-28, PR 7 step 1: DONE (read-only).** The eBay Developer Analytics
  `rate_limit` API, called with the prod app's keys (verified by secret hash), reports:
  - `buy.browse` limit **5,000 per 24 h** (window resets 07:00 UTC);
  - **1,150 used** at 03:40 UTC, i.e. ~20.6 h into the window, which is ~1,340/day
    (~27% of quota).

  **The plan's ~4,900/day estimate was wrong.** `sold_fetch_budget.calls_used`
  (2,591/day) counts worker *jobs* that took a budget token, not actual eBay HTTP
  calls: most jobs are answered by PPT or PriceCharting before the Browse leg runs.
  **There is ~3,600/day of headroom**, so batch 22 is safe on eBay quota and step 2
  (the deal-crawl cadence) is not quota-blocked. Still open: the cause of the 9/19–9/22
  `invalid_client` 401s. Re-read the quota with:
  `GET https://api.ebay.com/developer/analytics/v1_beta/rate_limit/?api_context=buy`
  (client-credentials token).
- **2026-09-28, PR 3, gate 1:** show **both** badges. A new-release card whose price
  is asking-only (`market_cents` null, basis `low`/`direct`) shows "New release"
  **and** "Asking". This replaces the one-badge precedence in `tcgPriceBadge()`, so
  the helper must return a list, or the tile layout must fit two pills. Update the
  CLAUDE.md sentence "Precedence inside `tcgPriceBadge()`: new-release BEFORE
  asking". **Gate 2 (2026-09-28):** Top cards (`HomePage` + `SetsDirectoryPage` feeds)
  rank market-priced cards first; asking-only cards follow, still shown, with both
  badges. **Re-confirmed 2026-10-05** (both gates) when PR 3 started, run as (b) direct.
  **PR 3: DONE — merged 2026-10-05 (PR #100, `dacd9e1`).**
- **2026-09-28, PR 2, gate 3 + diagnosis:** step 1 found H2 (graded / pricier
  same-name sales leaking into PPT's ungraded `averagePrice` mean); H1 (shipping) and H3
  (depressed TCG) ruled out. Thresholds: a PPT comp is flagged / capped / alert-ineligible
  when its per-finish TCG baseline is **< $50** and comp/TCG **> 2.0×** (~1,412 newly
  flagged at decision time). The well-sampled carve-out (n ≥ 30, 4–8×) does **not**
  override this rule. Build option (a) now; the `medianPrice` probe (~12 PPT calls with
  the prod key) is a follow-up after this PR.
- **2026-09-28, scope:** legal and business pre-launch items (`docs/legal/PRE_LAUNCH_TODO.md`: entity, ToS placeholders, Stripe live mode, SMTP) are confirmed **out of scope** for this plan.
- **PR 2: DONE — merged 2026-10-05 (PR #98, `f10dff8`), migration `20261074000000`
  applied to prod before the merge; `portfolio-snapshot` deployed by CI.** Run as (a)
  Agent-Teams. Rule: a PPT comp > 2× a per-finish TCG price under $50 reads "under
  review" at any sample size, is capped at TCG in the portfolio (live + daily snapshot)
  and grading ROI, and never fires a sold-threshold alert. At ship: 1,583 of 5,089 priced
  PPT comps match (1,455 newly dimmed); $0 portfolio change; 0 alerts affected.
  **Open follow-ups:** the `medianPrice` probe (~12 PPT calls with the prod key —
  would PPT's median avoid the bias at the source?) and a browser pass.
  **2026-11-30: the `medianPrice` probe is moot** — PPT removed ungraded sales from its
  API on 2026-10-14 (there is no ungraded `medianPrice` to probe), the PPT sold leg was
  removed (workstream `ppt-graded-only`), and `20261084000000` deleted the 91 frozen PPT
  comps. The cheap-inflated rule itself is now inert (every consumer reads current comps,
  and no PPT comp remains); its three copies were left in place.
- **PR 1: DONE — merged 2026-09-28 (PR #95, `945a251`), migration `20261073000000`
  applied to prod before the merge.** Run as (a) Agent-Teams. Live: 2,358 → **1,115**
  deals, 0 above 0.8 × the per-finish TCG price. Post-gate operator calls (UI review):
  the deal card headlines the **lower** of comp vs TCG (struck through, with a source
  badge instead of a text label) and shows the other as a small italic footnote; the view
  gained `headline_discount_pct` / `headline_savings_cents` (vs that lower anchor) so the
  badge, the min-discount filter, the sorts and the alerts "25% off" tab all read one
  number. This supersedes gate 2's "keep `discount_pct` vs the comp" for display —
  `discount_pct` itself is unchanged. The original gates, for the record:
  - **Gate 1 (the rule):** a BIN listing must be ≥ 20% under **both** the comp and the
    per-finish TCG market price (~1,130 deals at audit time).
  - **Gate 2 (displayed discount):** keep `discount_pct` measured against the comp,
    and show the TCGplayer market price on the deal card so both anchors are visible.
  - **Gate 3 (condition exclusions):** option (a), plus the operator's general rule:
    **exclude any listing condition that could make the comparison misleading.** At
    minimum: `Graded` (slab vs an ungraded comp), and `Used` / `Open Box/Used` / any
    non-new condition on a SEALED product. Unstated (null) stays visible. The agent
    lists **every** distinct `listing_condition` value on prod (including localized
    ones like "Non gradata" = Ungraded) and classifies each as keep or exclude in the PR
    description, e.g. "For parts or not working" / damaged → exclude.

## PR overview and sequencing

| PR | Title | Touches | Migration | Can start |
|---|---|---|---|---|
| 1 | Deals must beat both the comp and the TCGplayer market | `market_deal_finder` view + `/deals` copy | yes | **DONE** (#95, 2026-09-28) |
| 2 | PokemonPriceTracker reads ~2× high on cheap cards | diagnosis, then `soldCompSource.ts`, portfolio blend (+ Edge mirror), alerts gate | yes (`20261074000000`) | **DONE** (#98, 2026-10-05) |
| 3 | "Asking" badge is hidden on new releases; home "Top cards" ranks asking prices | `tcgPriceBasis.ts`, `HomePage.tsx` | no | **DONE** (#100, 2026-10-05) |
| 4 | PriceCharting wrong matches: re-flag, block non-Pokémon, clean up | PC matcher, CLI script, cleanup migration | yes | **DONE** (#103, live 2026-10-08) |
| 5 | Health digest: fix the false alarm | `run_data_health_digest()` restate | yes | **DONE** (#105, live 2026-10-08) |
| 6 | Sold-comp refresh capacity and freshness | enqueuers, refresh tiers | yes | **DONE** (#108, live 2026-10-11) |
| 7 | Deal coverage and the eBay call quota | eBay quota audit, then deal-crawl cadence | yes (step 2) | step 1 **DONE**; step 2 now (PR 6 landed) |
| 8 | PriceCharting wrong-printing matches + outlier backlog | PC matcher, cleanup migration, `market_deal_finder` PC exemption | yes (`20261079000000`) | **DONE** (#111, live 2026-10-11) |
| 9 | Bulk outlier-review tool | review RPCs, outlier view columns, `/admin` outliers panel | yes (`20261080000000`) | **DONE** (#113, live 2026-10-11) |

**Why this grouping.** Each PR owns one user-facing claim and the code behind it, so a
reviewer holds one mental model per PR:
- PR 1: "this is a deal".
- PR 2: "this is what it sold for".
- PR 3: "this price is market vs asking".
- PR 4: "this PriceCharting number is this card".
- PR 5: "the alarm means something".
- PRs 6–7: throughput. These deliberately wait for data on the batch-22 change, so
  capacity isn't changed twice at once.

**Conflict map for parallel agents:**
- **PR 5 is the only PR allowed to restate `run_data_health_digest()`.** If another PR
  wants a digest metric, hand it to PR 5 rather than restating the function in parallel.
  The body is ~850 lines and a parallel restate silently drops one side's change.
- PR 1 is the only PR that restates `market_deal_finder` — until PR 8, which restates
  it again (PriceCharting low-side exemption only) after PR 1 landed.
- PR 2 and PR 3 are both frontend, but in different files (`soldCompSource.ts` /
  `usePortfolioValuation.ts` vs `tcgPriceBasis.ts` / `HomePage.tsx`).
- PR 4 finishes before the outlier triage (ops task after PR 4).

---

## PR 1 — Deals must beat both the comp and the TCGplayer market

> **DONE 2026-09-28** — merged as PR #95; live on prod (1,115 deals). See the decisions
> log entry for the post-gate UI changes. The section below is the original spec.

**Why these changes are grouped:** each change alters what `/deals` (and the alerts
page's "25% off" tab, which renders the same `DealCard`) claims is a deal. Changing
the gate and the page copy together keeps the claim and the rule in one review.

### Observed
- `market_deal_finder` holds **2,362** rows: PPT 1,738 · PriceCharting 607 ·
  observed 17.
- Measured against the **TCGplayer price for the same finish**
  (`tcgplayer_primary_price_cents(prices, legacy, card_type::text)`):

  | Source | Deals | BIN ≥ TCG market | Comp > 2× TCG | ≥20% under TCG too |
  |---|---|---|---|---|
  | PPT | 1,738 | **610 (35%)** | 732 | 741 |
  | PriceCharting | 604 | 139 | 128 | 391 |
  | observed | 17 | 15 | 4 | 0 |

  So **1,132 of 2,362** listings are also a discount against the TCGplayer market.
  The rest are "deals" only because the comp sits well above the market. The median
  comp/TCG ratio among PPT deals is **1.8×**. Deals select for high comps, which is
  exactly how an inflated comp turns into a fake deal.
- 576 PPT deals rest on 1–2 sales. Sample size is not the main driver, though (see
  PR 2): even PPT deals with n ≥ 10 have 189 of 530 listings at or above TCG market.
- The view's ratio guard uses the **card-level** `pci.tcgplayer_price_cents`, not the
  per-finish price. For a Normal comp on a card whose card-level price is the Holo
  price, the guard checks the wrong baseline.
- The page copy says "Comps come from real eBay sold prices, not asking prices"
  (`DealsPage.tsx:45`, `alerts/DealsTab.tsx:38`). Yet 1,738 deal cards carry the
  **"Est."** badge, which is the PPT label (`soldCompSource.ts:32`, "a third-party
  aggregator, not eBay data we pulled ourselves"). 607 are PriceCharting. The copy
  over-claims.
- Listing condition (`bin_condition`): Ungraded 1,706 · null 471 · New/Factory Sealed
  119 · New 20 · Used 17 · Open Box/Used 8 · Non gradata 7 · **Graded 6**. A graded
  slab measured against an ungraded comp is not a comparable deal, and neither is an
  opened sealed product. Measure which of the Used / Open Box rows are sealed before
  deciding.

### Fix
1. **New migration `20261073000000`** restating `market_deal_finder`. Copy the body
   from `20261063000000_deal_finder_condition_over_pricecharting_cap.sql` **verbatim**
   and change only:
   - Compute a per-finish TCG baseline once (a `cross join lateral`, like the existing
     `b` for `bin_cents`):
     `public.tcgplayer_primary_price_cents(pci.tcgplayer_prices_by_finish, pci.tcgplayer_price_cents, r.card_type::text)`.
     It is plpgsql `immutable` and SECURITY INVOKER, and its defining migration
     (`20260923000000`) doesn't revoke EXECUTE. So the anon-readable security_invoker
     view should be able to call it. Confirm no later migration revoked it, and
     verify anon can still select from the view after the change.
   - Deal band: keep `bin/comp between 0.25 and 0.80` **and** add `bin <= 0.80 × tcg`
     whenever the TCG baseline is > 0. With no TCG baseline, keep today's comp-only
     rule. That tail (vintage/promo with no TCG price) is what PriceCharting serves.
   - Point the ratio guard (`sold_comp_ratio_ok` / the PriceCharting 4× cap) at the
     per-finish baseline instead of `pci.tcgplayer_price_cents`.
   - Condition exclusions per decision gate 3.
   - **Any new output column goes at the END** of the select list;
     `create or replace view` cannot reorder or insert columns. Grants carry over.
2. **Copy** in `DealsPage.tsx` and `alerts/DealsTab.tsx`: say what's true, e.g.
   "priced at least 20% under both recent sold prices (eBay sold data from our own
   tracking or third-party sold aggregates) and the TCGplayer market price — never
   asking prices."
3. `DealCard.tsx`: show the TCGplayer market next to the comp, so both anchors are
   visible (per gate 2).
4. **Leave these alone on purpose:** `market_comps_next_deal_cards()` and
   `admin_deal_coverage` stay source-agnostic supersets (see CLAUDE.md, Deal finder
   row). Do not tighten them. `useDealFinder`'s filters operate on `discount_pct` and
   need no change unless gate 2 changes that column's meaning.

### Files
`supabase/migrations/20261073000000_*.sql` (new), `listing-admin/src/DealsPage.tsx`,
`listing-admin/src/alerts/DealsTab.tsx`, `listing-admin/src/DealCard.tsx` (+ test),
`__tests__/integration/markSold.integration.test.ts` (asserts view behaviour; extend
it), CLAUDE.md Deal finder row, `docs/DATA_FLOWS.md` §3, `docs/DATABASE.md`.

### Invariants / gotchas
- Invariant #2: this is a read-side view change only; no comp writes.
- Keep `is_real_sold_source()`, the 30-day comp freshness backstop, the low-value
  floor via `low_value_price_threshold_cents()` (never a bare `99`), and the
  `market_listing_qty_ended` exclusion exactly as they are.

### Verification
- Before/after row counts per source (expect ~1,132 plus/minus drift).
- Every surviving row satisfies both bounds:
  `select count(*) from market_deal_finder where bin_price_cents > 0.8 * <per-finish tcg>`
  must return 0.
- Anon REST read of `/rest/v1/market_deal_finder` still works.
- `DealCard.test.tsx` + `DealsPage` tests pass; tsc clean.
- `admin_pricecharting_suspicious_tail.has_deal` is still false for every row.

### Decision gates — ask before coding
1. **The rule.** Recommended: BIN must be ≥20% under **both** the comp and the
   per-finish TCG market (~1,132 deals). Alternative: keep the comp-only band but cap
   the comp at 2× TCG (keeps more rows, weaker claim).
2. **Which discount to display.** Recommended: keep `discount_pct` vs the comp, and
   show the TCGplayer market on the card so the user sees both anchors. Alternative:
   show the discount vs the lower anchor (the conservative number).
3. **Condition exclusions.** Recommended: exclude `Graded`. Exclude `Used` /
   `Open Box/Used` only for sealed products, after measuring which rows are sealed.
   Keep null (unstated) visible, as today.

### Out of scope
PPT's valuation elsewhere (PR 2); deal coverage (PR 7).

---

## PR 2 — PokemonPriceTracker reads ~2× high on cheap cards

> **DONE 2026-10-05** — merged as PR #98; live on prod. See the decisions log entry
> "PR 2: DONE" for what shipped and how it was verified.

**Why these changes are grouped:** this is one data defect, PPT's sold average on
low-value cards, and three places it leaks: the displayed trust level, the portfolio
value, and sold-threshold alerts. `/deals` is already handled by PR 1's
TCG-market anchor. The PR **starts with a diagnosis** because the right fix depends
on the cause.

### Observed
PPT comp vs the per-finish TCG price (5,012 comps with both):

| TCG price | Sales | Comps | Median comp/TCG | > 2× TCG |
|---|---|---|---|---|
| < $20 | n < 3 | 1,094 | 1.91× | 516 |
| < $20 | n 3–9 | 657 | 2.39× | 410 |
| < $20 | n ≥ 10 | 316 | **2.60×** | 228 |
| ≥ $20 | n < 3 | 906 | 1.17× | 216 |
| ≥ $20 | n 3–9 | 1,027 | 1.21× | 219 |
| ≥ $20 | n ≥ 10 | 1,013 | 1.25× | 228 |

By TCG price band, all samples: < $5 **2.44×** · $5–20 **2.10×** · $20–100 1.41× ·
$100+ **0.96×**.

For comparison: PriceCharting median 1.00×, browse_estimate 1.02×, observed 1.37×.

**The bias is driven by price, not sample size.** More sales make it worse, not better,
so the existing thin-sample degrade (`THIN_SAMPLE_MIN = 3` in `soldTrustAssessment`)
can't fix it. On $100+ cards PPT is accurate.

How it leaks today:
- **Display:** `soldCompFlaggedForFinish` only dims outside 0.25–4×. A $3 card with a
  PPT comp at 2.5× reads as a normal "Medium confidence" sold price.
- **Portfolio:** `blendUnitValueCents()` (`usePortfolioValuation.ts:225`) takes
  `max(TCG, sold)` and caps only *asking* comps. An inflated real-sold PPT comp
  therefore **raises** a holding's value, and the `portfolio-snapshot` Edge Function
  mirrors that.
- **Alerts:** `due_sold_threshold_alerts()` applies no ratio band. A cheap card's
  inflated PPT comp can fire a `sold_above` alert.

### Step 1 — diagnosis (required; report findings to the operator before step 2)
Pick ~10 sub-$20 singles with PPT n ≥ 10 at > 2× TCG and compare PPT's raw response
(`_shared/listing/pokemon_price_tracker.ts`; call it the way the worker does) with the
card's TCGplayer data. Hypotheses to confirm or kill:
- **(H1)** PPT's sold average includes shipping. On a $3 card, $4 shipping dominates.
  This is the leading suspect, because the bias fades as price rises.
- **(H2)** It pulls in graded, lot or look-alike sales (the `20261017000000`
  contamination class).
- **(H3)** TCGplayer "market" on bulk-adjacent cards is depressed by volume sellers, so
  both numbers are "true" but measure different things.

If the response carries per-sale detail, the fix may be at extraction (e.g., subtract
shipping) rather than at display.

### Step 2 — fix (per decision gate 1)
- **(a) Display + valuation (recommended default):**
  - Add a price-tier rule to `soldCompFlaggedForFinish`, e.g. a PPT comp on a
    finish whose TCG baseline is < $20 and whose ratio is > 2× reads as flagged /
    "under review". Keep the existing well-sampled carve-out
    (`soldCompRealSoldTrusted`) out of this tier unless the diagnosis says otherwise.
  - Cap such comps at TCG in `blendUnitValueCents()`, and mirror it **identically** in
    `supabase/functions/portfolio-snapshot/index.ts`, or the value-history chart
    stops matching the hero total.
  - Keep `soldCompDrivesValue()` in `collectionMetrics.ts` in sync with the blend.
    CLAUDE.md says it mirrors the blend and must change with it.
- **(b) Write-time:** tighten `_shared/listing/ppt_sold_guard.ts` for sub-$20
  baselines. Existing stored values are **not** fixed by this (no-overwrite keeps the
  last-known-good value), so it also needs a cleanup migration (`20261074000000`,
  following `20261017000000`'s pattern). That is more invasive and destructive.
- **(c) Extraction fix**, if H1 or H2 is confirmed and PPT's response allows it.
- Alerts: add the same tier rule to `due_sold_threshold_alerts()` only if the
  operator wants it (gate 2); that is a migration.

### Files
`listing-admin/src/soldCompSource.ts` (+ `soldCompSource.test.ts`),
`listing-admin/src/usePortfolioValuation.ts` (+ test),
`listing-admin/src/collection/collectionMetrics.ts` (+ test),
`supabase/functions/portfolio-snapshot/index.ts`, possibly `ppt_sold_guard.ts` /
`pokemon_price_tracker.ts`, CLAUDE.md (Sold comps row, Portfolio valuation row),
`docs/BACKEND.md`.

### Invariants / gotchas
- The pure `soldCompFlagged()` is the SQL mirror of `sold_comp_ratio_ok()`. A
  display-only divergence has precedent (the item-#3 carve-out) but must be documented
  as deliberate in CLAUDE.md.
- `REAL_SOLD_SOURCES` / `is_real_sold_source()` stay unchanged. PPT is still a real
  sold source, just a biased one on cheap cards.
- Portfolio parity: the live hero total must equal the daily snapshot. Test both.

### Verification
- Count of PPT comps newly flagged, by price band.
- Portfolio total before/after for the real collection (the single snapshot row per
  day).
- Vitest suites pass; the portfolio-snapshot mirror has a matching test or explicit
  parity note.

### Decision gates — ask before coding
1. After the diagnosis: which fix, (a) display + valuation cap, (b) write-guard +
   cleanup, or (c) extraction? Recommended: (a), unless the diagnosis finds a clean
   extraction fix (c).
2. Should sold-threshold alerts also ignore flagged cheap PPT comps? Recommended: yes,
   in the same PR, as a small `due_sold_threshold_alerts()` migration.
3. Exact thresholds (the $20 line and the 2× ratio). Recommended: set them from the
   diagnosis, not from this table alone.

### Out of scope
PriceCharting's low-side (< 0.5×) tail; that belongs to PR 4's follow-up.

---

## PR 3 — "Asking" badge is hidden on new releases; home "Top cards" ranks asking prices

> **DONE 2026-10-05** — merged as PR #100 (`dacd9e1`), run as (b) direct; frontend
> only, no migration. `tcgPriceBadges()` returns both badges; Home + `/sets` rank through the
> shared `topSetCards.ts`. Prod moved since the audit: Mew R/RGB now has a market
> price ($6,000.27) and stays #1; Mew B/RGB ($3,800, asking-only) is the only
> asking-only card in the newest set's top 100 and now falls out of the top 20.


**Why these changes are grouped:** both are the same honesty gap on the same surface,
the home page's latest-release feature. An asking price is shown without saying so,
and then used to rank. Frontend only, with no migration.

### Observed
- Home → Latest release → Top cards shows #1 **Mew R/RGB $5,999.00**, #2 **Mew B/RGB
  $5,322.74** and #3 Mew G/RGB $3,624.87, each with a "New release" pill.
  - For R/RGB and B/RGB, `market_cents` is **null**: the number is a single asking
    listing's `low_cents`, with `high_cents` $50,000.
  - G/RGB does have a market price ($3,624.87), but its low is $3,955.49.
- `tcgPriceBadge()` (`tcgPriceBasis.ts:139`) returns `NEW_RELEASE_BADGE` **before**
  it looks at the basis, so an asking-only new-release price never shows "Asking".
  CLAUDE.md records this precedence as deliberate ("new-release BEFORE asking — only
  one badge fits").
- `HomePage.tsx:114` orders the feature by the card-level `tcgplayer_price_cents`,
  which **falls back to the asking low**. Asking-only cards therefore float to the top
  of the "top cards" ranking. `SetsDirectoryPage` feeds the same carousel; check it
  too.

### Fix
1. `tcgPriceBadge()`: per gate 1. Recommended: when the basis is `low`/`direct`
   (asking), return the Asking badge even inside the release window. If the operator
   prefers both badges, make the tile layout fit two.
2. Top-cards ranking: rank by a market-backed price. Either drop asking-only cards from
   the top N, or sort them after market-priced ones. The carousel is a small fixed
   list, not paginated, so fetching a slightly larger N and re-ranking client-side is
   acceptable. It does not break the server-pagination rule the grids follow.
3. **Keep `tcgPriceBasis.ts` dependency-free.** The public-pages Astro build imports
   it via `CardPricingPanel`.

### Files
`listing-admin/src/tcgPriceBasis.ts` (+ `tcgPriceBasis.test.ts`),
`listing-admin/src/HomePage.tsx`, `listing-admin/src/SetsDirectoryPage.tsx`,
`listing-admin/src/LatestSetCarousel.tsx` (+ test), `CatalogGrid.test.tsx`
(precedence assertions), CLAUDE.md (Catalog results grid row, the "Precedence inside
`tcgPriceBadge()`" sentence), `docs/FRONTEND.md`.

### Verification
- Unit tests for each precedence case.
- A browser check of `/` logged-out: the Mew tiles read "Asking", or are no longer in
  the top ranks. Use Playwright if no browser tool is available; it's installed
  globally (`npm root -g`).

### Decision gates — ask before coding
1. Badge precedence. Recommended: Asking wins when the price is asking-only.
   Alternative: show both.
2. Ranking. Recommended: rank market-priced cards first, and show asking-only cards
   after them with the Asking badge. Alternative: exclude asking-only cards from the
   ranking.

---

## PR 4 — PriceCharting wrong matches: re-flag, block non-Pokémon, clean up

> **DONE 2026-10-08** — merged as PR #103, migration `20261075000000` applied,
> `recompute-pricecharting-flags --apply` run. Selection at review time (2026-10-07):
> 652 cards (gross 426, non-Pokémon 173, both 53) / 570 comps / 1,451 snapshots.
> After: non-Pokémon mappings with an id 0; `admin_pricecharting_suspicious_tail`
> 697 → 290; `admin_sold_comp_outliers` 1,554 (PriceCharting 1,296);
> `console_name_mismatch` 7,361 → 5,281, `card_number_mismatch` 1,112 → 1,407.
> 48 h re-acquire check: PASSED 2026-10-10 — 0 PriceCharting comps on negative-cached cards (expected 0).

**Why these changes are grouped:** every change concerns whether a PriceCharting
number belongs to the card it's attached to. The order matters inside one PR:
1. stop new wrong matches (matcher guard);
2. make the review flags accurate (re-flag script);
3. only then remove the stored bad values (cleanup migration). A cleanup without the
   guard just lets the next pass re-create them.

### Observed
- PriceCharting is now the largest sold source (6,576 comps). It accounts for **1,177
  of ~1,450** unacknowledged outliers (81%).
- `admin_pricecharting_suspicious_tail`: 514 comps > 4× TCG, **342 > 8×** (gross).
  Match-quality flags on the gross rows: 0 flags 88 · 1 flag 216 · 2 flags 38.
  `has_deal` is false on every row, so the `20261061000000` cap works.
- **128 mappings point at non-Pokémon products; 86 of them have a stored, displayed
  comp.** By `console_name`: Comic Books Pokemon Adventures 22 · Nintendo DS 13 ·
  Marvel 2024 Upper Deck Studios 11 · PAL Nintendo DS 9 · YuGiOh 2025 Mega Pack Tin 8
  · YuGiOh Starter Deck: Joey 5 · YuGiOh World Championship 2012 5 · PAL Nintendo
  Switch 5 · Dragon Ball Fusion World Promos 4 · …

  Query:
  `select console_name, count(*) from pokemon_card_pricecharting_id where pricecharting_id is not null and console_name !~* '^pok[eé]mon' group by 1 order by 2 desc`

  The token-overlap bar in `extractPriceChartingMatch()` can't catch these: a card
  named "Pikachu" overlaps a Pikachu comic or DS game.
- **The mapping flags are stale.** `console_name_mismatch` is true on 5,428 of 6,711
  mapped rows (81%). Recomputing with today's `consoleNameMatchesCardSet()` (the
  2026-09-16 era-prefix fix; stored rows are never recomputed) brings it to **3,272**.
  The remaining mismatches are mostly promo / catch-all naming ("Pokemon Promo" vs "SV:
  Scarlet & Violet Promo Cards"; "Prize Pack Series Cards").
- `card_number_mismatch`: stored 456 → recomputed **823**, because rows resolved before
  the column was added (2026-09-10) default to false. 98 mapped rows have no
  `console_name`.
- A low side exists too: 1,211 PC comps sit < 0.5× TCG. It is exempt from deals and
  plausible for vintage raw vs TCG, but it's unreviewed. Measure only; don't delete in
  this PR.

(The recompute numbers came from running the exported helpers in
`supabase/functions/_shared/listing/pokemon_price_charting.ts` under Deno against a
read-only dump of the mapping table.)

### Fix
1. **Matcher guard.** In `extractPriceChartingMatch()` / `searchPriceCharting()`,
   refuse a top hit whose `console-name` doesn't start with `Pokemon`/`Pokémon`. Log
   `[pricecharting_non_pokemon_match]` and return null. Result: no mapping is cached,
   the card is re-searchable, and the chain falls to Browse.

   Check PriceCharting's API for a server-side way to restrict the search to Pokémon
   products; it would be cleaner if one exists. Add Jest cases.
2. **Re-flag script:** `listing-pipeline/cli/recompute-pricecharting-flags.ts` (Node
   `tsx`, service role).
   - Recomputes `console_name_mismatch` and `card_number_mismatch` for every mapped row
     using the **exported pure helpers** (import them the way the Jest tests do). Do
     not re-implement them in SQL; that would be a second copy to keep in sync.
   - Dry-run by default: prints before/after counts. `--apply` writes.
   - It writes only to `pokemon_card_pricecharting_id`. That table has no
     single-writer invariant, and `market_sold_comps` is untouched.
   - The operator runs `--apply`.
3. **Cleanup migration `20261075000000`**, following
   `20261017000000_ppt_sold_guard_contamination_cleanup.sql` (read its header), for
   the selection chosen in gate 1:
   - Negative-cache the mapping: `pricecharting_id = null`, row kept. Per CLAUDE.md,
     "row + NULL id = searched and nothing matched", which is permanent; DELETE the
     row only to force a re-search.
   - Delete the matching `source = 'pricecharting'` rows from `market_sold_comps`, and
     their `market_sold_comp_snapshots`, so `card_price_history` stops forward-filling
     them.
   - Negative-cache **before** deleting, in the same migration, so no worker pass can
     re-store the value in between.
   - Header must explain why a migration-borne write to `market_sold_comps` is
     acceptable (the invariant-#1 precedent: `20260702150000`, `20260720000000`,
     `20261017000000`, `20261019000000`, `20261025000000`).
4. Re-run `admin_pricecharting_suspicious_tail` and `admin_sold_comp_outliers` and
   record the drop.

### Files
`supabase/functions/_shared/listing/pokemon_price_charting.ts` (+
`__tests__/listingPipeline/pokemonPriceCharting.test.ts`),
`listing-pipeline/cli/recompute-pricecharting-flags.ts` (new) + `package.json` script,
`supabase/migrations/20261075000000_*.sql` (new), CLAUDE.md PriceCharting row (the
"A stored `console_name_mismatch` is not recomputed" sentence becomes "recompute via
the script"), `docs/DATA_FLOWS.md` §2, `docs/OPERATIONS.md` (how to run the script).

### Invariants / gotchas
- Resolve-once mapping: never add re-search-every-pass logic.
- Never touch the stored-comp 4–8× band (CLAUDE.md: "a future round must not widen
  the floor").
- The PC write path bypasses the TCG-ratio write guard **on purpose**. Don't "fix" this
  PR by adding the guard back.
- Edge Function imports use pinned `npm:` specifiers only.

### Verification
- Script dry-run output (before/after counts) goes in the PR description.
- Migration tested on the local stack with seeded rows: the gross comp is deleted, the
  mapping is NULL, and a control comp survives.
- 48 h after the operator applies it: the deleted cards have not re-acquired a
  `pricecharting` comp.

### Decision gates — ask before coding
1. **Cleanup selection.** Recommended:
   - all 128 non-Pokémon mappings;
   - plus the gross (> 8×) rows with ≥ 1 flag **after** re-flagging, using a
     self-consistent TCG baseline (same rule as `20261017000000`).

   The 88 gross-with-zero-flags rows go to the operator as a list for manual review,
   not auto-deleted.
2. OK to delete the comps (destructive), or negative-cache only and let the rows age
   out? Recommended: delete. A negative-cached mapping leaves the bad stored value in
   place forever (no-overwrite).
3. Does the operator want to review the final list before the migration is written?

### Ops task after PR 4 — outlier backlog triage (no code unless tooling is needed)
After PR 4's migration is applied, re-count `admin_sold_comp_outliers`. Triage what's
left with `review_sold_comp()` (the operator's review verdicts), per the
`20260721000000` review-queue design. If the remaining backlog is too large to review
row by row, propose a small bulk-review tool as its own PR, and ask the operator
first. Target: `outlier_growth` stops firing because new outliers are rare and get
reviewed, not because the metric was muted.

**Re-measured 2026-10-11 → promoted to PR 8 (see below).** 1,555 outliers, 1,519
unreviewed (36 `bad_data`, 0 `confirmed_correct`): PriceCharting 1,323 · PPT 173 ·
browse_estimate 56 · observed 3. `outlier_growth` still fires (digest `outlier_count`
1,542 on 10-10).

**The low side is NOT genuine vintage pricing — it is mostly wrong PriceCharting
matches.** An earlier recap assumed the 1,030 PriceCharting comps under 0.25× TCG were
the "vintage ungraded sits below TCGplayer" case; sampling refuted it:
- Singles (852 low-side): secret / full-art / promo / variant matched to the REGULAR
  printing — e.g. Gyarados V (Full Art) 171/203, TCG $18.89, stored PC $2.62 from
  "Gyarados V #28"; Flannery (Secret) 215/198 → "Flannery #139". 349 carry
  `card_number_mismatch`, 531 `console_name_mismatch` (weaker: known false positives
  on promo/League sets), 115 no flag, 59 no mapping row at all.
- Sealed (178 low-side): 104 are case / display / "[Set of N]" SKUs matched to ONE
  unit — e.g. Rebel Clash Booster Box **Case** (TCG $5,800) → "Booster Box" ($443).
- High side (293, > 4×): 241 singles (116 number-mismatch) + 52 sealed.
- 33 live `/deals` rows rest on a PriceCharting comp that is in the outlier list
  (the low side is exempt from the deal ratio gate since `20261061000000`).
- 1,496 live mappings carry `card_number_mismatch` catalog-wide, not just outliers.

**Why review verdicts alone don't work here:** `confirmed_correct` only silences the
alarm (display still dims it, deals/alerts still use it, and the next 3-day PC refresh
writes a new value that breaks the pin). `bad_data` deletes the comp but leaves the
mapping, so the next refresh rewrites the same wrong price. The fix for a wrong match
is the mapping (NULL `pricecharting_id` = negative cache), then the comp — PR 4's
`20261075000000` pattern — plus a matcher change so the same class is refused at match
time.

---

## PR 5 — Health digest: fix the false alarm

**Why these changes are grouped:** every digest change needs a full restate of
`run_data_health_digest()`, so they batch into one restate by one agent. The goal is a
digest that is "healthy" when nothing is wrong. It has been unhealthy daily since
2026-09-09, and an always-red alarm gets ignored.

### Observed
- **`suspicious_release_dates` is a false positive.** The collect query in
  `20261046000000_fix_suspicious_release_dates_query.sql` (~line 526) filters
  `pci.set_release_date >= current_date - 3` with **no upper bound**. So any future-dated
  presale set first seen > 30 days ago trips it. Today's hit, `ME06: Delta Reign`, has
  21 cards dated **2026-11-06** and was first seen 2026-08-22. It is a real presale
  set, not the tcgcsv rolling-date clobber the alarm exists for.
- **`catalog_failed_groups`** = group 24461 `MEE: Mega Evolution Energies`
  (`8/16 … shift > 50%`). This is the case CLAUDE.md documents: 8 "(30th
  Celebration)" energies added 2026-08-29, whose real drops are 96.9–99.0%. CLAUDE.md
  says "fix that class with a curated price row, not by loosening this". This is an
  ops decision, not a code change.
- **`outlier_growth`** is a real signal; PR 4 plus the triage address it.
- `finish_drift_count` 7 and `tcg_baseline_inconsistent_finishes` 3,963 were not
  investigated. Note them; don't expand scope.

### Fix
1. Migration `20261076000000`: restate `run_data_health_digest()` from
   `20261046000000` (the latest definition; confirm nothing later restates it). The one
   change: add `and pci.set_release_date <= current_date + 3` to the `suspicious` CTE.
2. Optional, per gate 1, because a restate is happening anyway:
   - a `pricecharting_calls_24h` metric, read from `pricecharting_api_budget`
     (CLAUDE.md lists it as "not built … needs a full restate");
   - a `sold_queue_ready_by_priority` metric, which would have made PR 6's starvation
     visible.
3. Re-assert the invariant-#9 revoke and the grants the prior migration carried; copy
   them exactly.

### Verification
- Run the new `suspicious` CTE as a standalone SELECT against prod (read-only): it
  returns 0 rows today.
- Local stack: the function executes, and the metrics JSON has the same keys plus the
  new ones.
- After the operator applies it: the next 13:00 UTC digest has no
  `suspicious_release_dates` issue.

### Decision gates — ask before coding
1. Add the two optional metrics in this restate? Recommended: yes. They are cheap and
   make PR 6/PR 4 outcomes visible.
2. MEE group 24461: (a) acknowledge it in the admin failed-groups panel (quiets the
   WARN until the error text changes), or (b) curated `pokemon_card_price_override` pins
   for the 8 energies so the gate passes, then remove the pins. Recommended: (a) now,
   and (b) only if those 8 prices matter to someone.

---

## PR 6 — Sold-comp refresh capacity and freshness

> **DONE 2026-10-11 — merged as PR #108 (`81baf09`), migration applied to prod
> before the merge.** Migration `20261077000000_sold_capacity_rotation.sql` + Edge changes in
> `_shared/listing/market_refresh.ts`, `pokemon_price_tracker.ts`,
> `market_sold_comps_ingest_card.ts`. Done: [x] tranche split 4 × 25 (time-budget
> fix) · [x] A, PriceCharting 3-day rotation (+ sealed → Normal target, stale p30
> queue rows dropped) · [x] B, cold 21 d for priced cards (+ one-off pull-in) ·
> [x] C, non-primary finishes (sweep Part C) · [x] PPT "empty" cache. Post-apply
> check: 4 tranche jobs live, ready priority-30 queue 3,992 → 17. Still to watch:
> `time_budget_hits` → 0, `stale_ratio_pct` falling. The section below is the
> original spec.

**Earliest start: 2026-10-01** (72 h after the batch-22 change at 2026-09-28 03:04
UTC). Changing enqueue policy while the capacity change is still settling would make
both unmeasurable.

**Why these changes are grouped:** they all decide which cards the sold worker spends
its fixed daily capacity on. Every sub-fix trades capacity against the others, so they
must be sized together from one measurement.

### Observed
- The worker processed exactly 2,592/day (18 × 144) through 9/27: saturated. The
  Browse sold budget ran 2,591 of 5,000.
- Queue: **2,485 ready at priority 30**, the lowest band, fed by
  `market_sold_enqueue_pricecharting_mapped()` (`20261054000000`, daily 05:00 UTC, up to
  5,000 cards). Oldest 46 h. Nothing else was backlogged.
  - That enqueuer's `on conflict` doesn't reset `enqueued_at`.
  - At daily cadence and bottom priority it can't drain.
  - A PC-enqueued card runs the **whole** source chain (observed → PPT → PC → Browse),
    so it also spends PPT credits and a Browse call. Verify this in
    `market_sold_comps_ingest_card.ts`.
- `stale_ratio_pct` 25.4%, rising from 18.4% on 9/21. Stale (> 21 d) by source:
  browse_estimate 3,147/4,132 (76%) · PPT 864/5,055 (17%) · PriceCharting 0.
- **Ruled out:**
  - guard rejections: 0 of the stale comps had one in 21 d;
  - finish drift: 6 rows.
- **The worker simply hasn't revisited them:** only 100 of 3,147 stale browse_estimate
  comps were touched in 21 d.
- **Causes found:**
  - **Cold-tier interval (30 d) is longer than the 21-day staleness threshold**, so a
    cold card is "stale" by construction for ~9 of every 30 days. Median time until
    these comps come due is 4–6 days.
  - The general refresher for non-hot singles is `market_sold_sweep_background(0, 100)`
    (the PPT tranche, priority 35, 100/hr). It enqueues the **primary finish only**, so
    non-primary-finish comps never refresh through it: **409 of 426** are stale.
  - `market_sold_enqueue_due()` only enqueues Hot 24.

### Pre-measurement 2026-10-08 (PR 5 session, read-only — re-check before building)
- **`time_budget_hits` = 7 in 24 h; the rule above says it must stay 0.** Seven runs
  (10-07 22:51Z → 10-08 03:51Z, all at :51 or :01) dequeued 22 items, processed 13–19 of
  them, and ran 101–112 s against the 100 s budget. The leftover leases are released,
  not lost, but that capacity is wasted.
  - Daily p95 run time: 44–51 s before batch 22 → 64–78 s after → **101 s on 10-08**.
    Avg 34 s → 51 s.
  - Earlier days had 0–2 hits each.
  - Find the cause before choosing between dropping the secret back to 18 and fixing a
    slow leg. The clustering at :51/:01 suggests one hourly job's calls are slowing the
    worker's runs; check that first.
- `market_sold_fetch_health`: processed 3,091/24 h. `api_budget_hits` 0, `errors` 0.
- **Priority 30 did NOT drain:** 4,316 ready, oldest 32 h (2,485 at audit time). It is
  the only band with a backlog. The digest now records this daily as
  `sold_queue_ready_by_priority` (PR 5).
- **`stale_ratio_pct` fell, then came back up:** 25.8 (9/28) → 19.2 (10/3) → **27.9**
  (10/7–10/8), above the audit value. It is not falling, so this PR is **not** shrinking
  to B + C.
- PriceCharting calls: ~2,900/day of the 15,000 cap (`pricecharting_calls_24h`).

### Fix (choose after measuring; may split into 6a/6b)
- **A. PriceCharting rotation.** Change `market_sold_enqueue_pricecharting_mapped()` to
  enqueue only cards whose PC comp is missing or older than N days (recommended 7),
  stalest first, with a daily limit (~1,000).
- **B. Cold tier vs staleness threshold.** Either shorten the cold interval to ≤ 21 d
  for cards with a **priced** comp (costs capacity; size it), or make the stale metric
  tier-aware. **Do not reopen the settled 21-day threshold itself** (CLAUDE.md, Sold
  comps row).
- **C. Non-primary finishes.** Extend the sweep to non-primary finishes that already
  have a priced comp, at the same priority band.
- **Respect:**
  - the priority ladder and Stage-3 notes in CLAUDE.md;
  - `time_budget_hits` must stay 0;
  - the sold Browse budget (5,000/day) and eBay's app quota (PR 7);
  - the PPT credit cap (`consume_ppt_call`, 10,500 allocated / 20,000 plan).

### Measure first (2026-10-01)
- `select * from market_sold_fetch_health;` — processed should be ~3,168/day, with
  `time_budget_hits` 0.
- `select priority, count(*), now()-min(enqueued_at) from market_sold_finish_queue where lease_until is null or lease_until < now() group by 1 order by 1 desc;`
  — has priority 30 drained with the extra ~576/day?
- `data_health_digest.metrics->>'stale_ratio_pct'` trend.
- If priority 30 drained and staleness is falling, **shrink this PR to B + C** and
  tell the operator.

### Decision gates — ask before coding
1. PriceCharting refresh cadence. Recommended: weekly rotation (~1,000/day); new
   mappings are enqueued immediately.
2. Fix B: shorten the cold interval for priced comps (capacity cost stated in the PR),
   or a tier-aware stale metric? Recommended: shorten it, if the measurement shows
   headroom.
3. Include C (non-primary finishes)? Recommended: yes; it's small (~426 rows).

---

## PR 7 — Deal coverage and the eBay call quota

**Why these changes are grouped:** raising the deal crawl spends eBay Browse calls,
and the sold worker just started spending ~576 more of them. Nobody should raise either
again without knowing the app's real eBay quota. Step 1 is read-only and should happen
**now**; step 2 waits for it and for PR 6's measurement. **Status 2026-10-11: step 1
done (decisions log); PR 6 landed, so step 2 is unblocked.**

### Observed
- Deal coverage 86% (9/9) → **66%** (9/27): 14,424 eligible cards, 9,507 with a BIN
  row < 14 d old. The BIN crawl refreshed ~700–770 cards/day over the last 7 days.
  - `market-comps-deal-refresh` runs `*/6`, `market-comps-ingest-trickle` runs `*/20`.
  - `MARKET_COMPS_BATCH_SIZE` = 20, `MARKET_COMPS_MAX_SEARCHES` = 2 (both confirmed
    by secret hash).
- Estimated eBay Browse usage per day:

  | Consumer | Calls/day |
  |---|---|
  | Sold worker | ~3,168 at batch 22 |
  | BIN crawl | up to 2 searches/card × ~740 ≈ 1,500 |
  | Qty poll `getItem` | ~240 (`browse_getitem_budget`) |
  | On-demand card-detail fetches | unknown |
  | **Total** | **~4,900+** |

  **If the app is on eBay's default Browse quota (5,000/day), it is at the edge.** The
  BIN crawl isn't counted in any DB budget table, so nothing in-app would notice.
  **CORRECTED 2026-09-28 (step 1 done):** actual usage is ~1,340/day of 5,000; see the
  decisions log. The sold-worker figure above counts jobs, not eBay calls.
- `market-comps-ingest-trickle` and `market-comps-deal-refresh` returned **eBay token
  401 `invalid_client`** 23 times between 9/19 and 9/22 (`cron_http_errors`), then
  stopped. The eBay secrets were last changed 2026-06-08. Cause unknown.

### Step 1 — quota audit (read-only; can start now)
- Get the app's real limits from eBay's Developer Analytics API (`getRateLimits`,
  application token) or the eBay developer portal.
- Get actual calls/day per consumer from Edge logs or the budget tables.
- Investigate the 9/19–9/22 401s: token caching, a concurrent refresh race, or an eBay
  incident.
- **If usage is within ~10% of the quota, tell the operator immediately.** The fix may
  be dropping the batch back to 18 or applying for eBay's Application Growth Check, not
  a code change.

### Step 2 — coverage (after step 1 + PR 6 measurement)
- If there is headroom: migration `20261078000000` re-schedules
  `market-comps-deal-refresh` from `*/6` to `*/4`, the next step CLAUDE.md's Deal
  finder row already names.
- If there isn't: rebalance instead (e.g., trickle `*/20` → `*/30` to fund the deal
  crawl).
- PR 1 will shrink the displayed-deal set but **not** the crawl universe; don't narrow
  `market_comps_next_deal_cards()` to match.

### Verification
- Quota and usage table in the PR description.
- 7 days after the operator applies step 2: `admin_deal_coverage.coverage_pct` trend
  up, and no eBay 429s.

### Decision gates — ask before coding
1. After step 1: raise the deal cadence, rebalance, or request more eBay quota first?
   Recommended: decide on the step-1 numbers.
2. The coverage target. Recommended: ≥ 75%, with the digest's `deal_coverage_low` floor
   (55) left as-is.

## PR 8 — PriceCharting wrong-printing matches and the outlier backlog

> Opened 2026-10-11 from the outlier triage that followed PR 4 (`admin_sold_comp_outliers`
> 1,557 rows, PriceCharting 1,325). Decisions: the 2026-10-11 log entry.

### Observed (2026-10-11, prod, read-only)
- PriceCharting's search query is the card name with our qualifiers stripped plus the
  set, and **no collector number**. Every printing in a set (regular, Full Art / SIR,
  Trainer Gallery, Master Ball / Poké Ball Pattern, Staff; a booster box and its case)
  therefore gets the **same** response, and the matcher took its top hit for all of them.
  The mapping is resolve-once and PC comps skip the TCG-ratio write guard, so the wrong
  printing is stored and refreshed forever.
- `review_sold_comp('bad_data')` does not stick for PriceCharting: 38 reviewed rows were
  re-written at the identical value by the next refresh.
- 224 PC comps have no mapping row (all last written 2026-09-15; never refreshed).
- Not verified: whether the correct printing is present in the same search response
  (no PriceCharting key locally). The matcher refuses when it is not.

### Rules (hand-checked sample precision)
| Rule | Selects | Precision |
|---|---|---|
| A | `card_number_mismatch` and the numbers differ after normalization (leading zeros, letter suffix, optional promo prefixes; gallery prefixes TG/GG/RC/H/SV are identity) | ~98% |
| B | sealed (blank number **and** blank rarity) matched to a different scope: lot vs unit, a card (`#N`), a code card vs the product | 100% / 95% / 100% |
| C2 | the PC product carries a bracketed variant tag our card lacks | 100% / 90% strict |
| C1n | our card is Staff / Master Ball Pattern / Poké Ball Pattern and the PC product is not | 100% |

### Fix
1. **Migration `20261079000000`:** negative-cache + delete the PC comps/snapshots the
   four rules select. Orphan comps are judged by C1n only (A/B/C2 need `matched_name`);
   live mappings with no comp are negative-cached too. Same migration: the
   `market_deal_finder` PC low-side exemption requires `pricecharting_mapping_trusted()`
   (live id, no number/console flag; SECURITY DEFINER because the mapping is
   operator-only under RLS and the view is anon-readable).
2. **Matcher:** `selectPriceChartingCandidates()` — prefer the hit with the matching
   number and printing (singles) or scope (sealed); refuse when none matches.
3. **Normalization:** `cardNumbersEquivalent()`; a digit-less `#XY-P` is no number.
   Recompute stored flags after landing.

### Measured at authoring (2026-10-11)
- Selection: 2,588 cards (2,361 with a PC comp, incl. 44 orphans; 227 comp-less live
  mappings), 2,361 comps, 6,154 snapshots.
- Outliers 1,557 → 634 (PriceCharting 1,325 → 402; other sources unchanged).
- PC comps < 0.25× TCG 1,090 → 347; PC comps 10,383 → 8,022.
- Deals 1,234 → 1,118 (PC 630 → 514); deals on a PC outlier comp 33 → 1.
- Flag recompute dry run (pre-cleanup): `card_number_mismatch` 1,496 → 1,452,
  `console_name_mismatch` unchanged (5,610).

### Land order
Merge first (CI deploys the queue worker with the new matcher), **then**
`supabase db push`, then `recompute-pricecharting-flags.ts --apply`. This reverses the
usual push-then-merge on purpose: nothing in the code needs the migration, and the
cleanup is self-selecting at push time, so merging first means no card is newly mapped
by the OLD matcher after the cleanup has run (push-first leaves that window open, and
nothing would catch what it creates). Either order is otherwise safe.

### Follow-ups (not in PR 8)
- Bulk outlier-review tool acting on the mapping → **PR 9** below.
- Digit-only token tightening of the overlap bar.
- The 180 orphan PC comps no rule can judge.

---

## PR 9 — Bulk outlier-review tool

> Built 2026-10-11 on `data-audit/pr9-outlier-review-tool`. Decisions: the 2026-10-11
> PR 9 log entry. Not landed.

### Observed (2026-10-11, prod, read-only, after PR 8)
`admin_sold_comp_outliers` = 634: PriceCharting 308 low / 95 high, PPT 33 low / 139
high, browse_estimate 55 low / 1 high, observed 1 low / 2 high. Only
`review_sold_comp()` (one row per click) existed, and for PriceCharting a `bad_data`
verdict does not stick. What the new filters show today:
- **PPT high side: 139**, of which **119** match `ppt_cheap_inflated()` (PR 2 class,
  already dimmed / capped / alert-gated) — the intended bulk "Looks right" target.
  127 are unreviewed; **12 carry a `bad_data` verdict whose pin still matches**, i.e. PPT
  re-wrote the same value after a bad_data review (the PriceCharting "doesn't stick"
  pattern exists for PPT too, at a smaller scale).
- **PriceCharting low: 308** (all unreviewed): `console_name_mismatch` 278,
  `low_confidence` 35, `card_number_mismatch` **0** (PR 8 rule A removed them), 20 with
  no mapping row (orphans). **PriceCharting high: 95**: `console_name_mismatch` 71,
  `low_confidence` 10, 3 orphans, 10 pinned `bad_data`.
- Browse low 55 (all unreviewed).

### Fix
1. **Migration `20261080000000`:**
   - `admin_sold_comp_outliers` gains appended columns `card_set`, `side`,
     `pc_card_number_mismatch`, `pc_console_name_mismatch`, `pc_low_confidence`,
     `pc_mapping_live` (flags NULL unless source = pricecharting). Same row set — the
     digest's `outlier_count` is unchanged.
   - `admin_sold_comp_outlier_facets` (security_invoker, operator-gated):
     `(dimension, label, n)` counts for the panel's filter options.
   - `review_sold_comps_bulk(p_items jsonb, p_verdict text, p_note text)` and
     `mark_pricecharting_wrong_match_bulk(p_items jsonb, p_note text)`; cap
     `bulk_outlier_review_cap()` = 200 (raw list length; more is refused, never
     truncated); empty lists refused; jsonb counts returned.
2. **UI:** `listing-admin/src/SoldCompOutlierPanel.tsx` + pure `outlierReview.ts`.

### Land order
`supabase db push` **first**, then merge: the panel queries the new view columns and
calls the new RPCs, so merging first breaks `/admin`'s outlier panel until the push.
Nothing in the migration depends on the code.

### Verification
- DB-backed `__tests__/integration/bulkOutlierReview.integration.test.ts` (18).
- Vitest `outlierReview.test.ts` (17) + `SoldCompOutlierPanel.test.tsx` (5).
- Not verified: a browser pass of the panel; behaviour against prod data.

---

## Deliberately not in this plan
- **Legal / business pre-launch items** (`docs/legal/PRE_LAUNCH_TODO.md`): legal
  entity, `[COMPANY NAME]` placeholders, Stripe live mode. **No Stripe secrets are set
  in prod at all**, so checkout can't work yet. SMTP and auth redirect URLs are also
  open there.
- **Top-24 movers vintage noise:** e.g. Lugia ▲$3,100, Charizard Star ▼$3,000. These
  are thin-market jumps, correctly labelled "largest change between two most recent
  TCGplayer updates". Separately, CLAUDE.md already flags that
  `tcgplayer_card_max_abs_price_delta_cents` has never been a 24-hour move.
- **PriceCharting low-side tail (< 0.5× TCG, 1,211 comps):** measure after PR 4 and
  decide separately.

## Success criteria (re-measure when all PRs are closed)
- `/deals`: 0 rows with a BIN ≥ the per-finish TCG market; the copy matches the rule.
- 0 PriceCharting mappings to non-Pokémon products; the gross (> 8×) PC tail is
  reviewed or removed; unacknowledged outliers stay flat.
- Health digest `healthy = true` on a normal day, with no false-positive WARNs.
- `stale_ratio_pct` < 15%; priority-30 queue age < 7 d.
- Deal coverage ≥ 75% with eBay usage < 80% of the confirmed quota.
- Trusted-price coverage (fresh real-sold comp within 0.5–2× TCG, cards ≥ $5) above
  today's 44%.

## Appendix — audit queries (read-only)
```sql
-- latest digest
select day_utc, healthy, issues, metrics from data_health_digest order by day_utc desc limit 1;
-- sold comps by source + staleness
select source, count(*), count(*) filter (where coalesce(last_checked_at,updated_at) < now()-interval '21 days' and sample_size is distinct from 0) stale21
  from market_sold_comps group by 1;
-- comp vs per-finish TCG, by source
with x as (select s.source, s.average_price_cents c,
  public.tcgplayer_primary_price_cents(p.tcgplayer_prices_by_finish, p.tcgplayer_price_cents, s.card_type::text) t
  from market_sold_comps s join pokemon_card_images p on p.id = s.pokemon_card_image_id where s.average_price_cents > 0)
select source, count(*), (percentile_cont(0.5) within group (order by c::numeric/t))::numeric(6,2) med_ratio,
  count(*) filter (where c > 2*t) gt2x, count(*) filter (where c < 0.5*t) lt_half from x where t > 0 group by 1;
-- deals that are also under the TCG market
with x as (select d.*, public.tcgplayer_primary_price_cents(p.tcgplayer_prices_by_finish, p.tcgplayer_price_cents, d.card_type::text) t
  from market_deal_finder d join pokemon_card_images p on p.id = d.pokemon_card_image_id)
select sold_source, count(*), count(*) filter (where bin_price_cents >= t) bin_ge_tcg,
  count(*) filter (where bin_price_cents < 0.8*t) under80_tcg from x where t > 0 group by 1;
-- queue by priority
select priority, count(*), now()-min(enqueued_at) from market_sold_finish_queue
  where lease_until is null or lease_until < now() group by 1 order by 1 desc;
-- PriceCharting non-Pokémon mappings
select console_name, count(*) from pokemon_card_pricecharting_id
  where pricecharting_id is not null and console_name !~* '^pok[eé]mon' group by 1 order by 2 desc;
```
