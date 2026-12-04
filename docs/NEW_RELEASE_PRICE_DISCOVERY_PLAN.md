# New-release price discovery — plan

## Why this plan exists

When a set or sealed product launches, its prices are real but not settled. They move
fast and almost always down. Today the app handles this with one descriptive label
(`NEW_RELEASE_WINDOW_DAYS = 30`, singles only). Nothing stops launch-window numbers from
reaching every surface that aggregates, compares or learns over time:
- Hot 24 and the delta chips;
- the sold-threshold alerts;
- the deal finder;
- the observed-sales comp;
- the TCG corroboration rule (PR #120);
- the outlier queue and the health digest.

The operator's design (workstream `new-release-cooling-off`, 2026-12-01):

> **Show new-set prices fully and live, framed as "price discovery". Store everything.
> Quarantine launch-window data from anything that aggregates, compares or learns over
> time.**

This file is the work queue for building that. It is written for agents who were not in
the measurement session. Each surface gets its current behaviour, its new behaviour, the
exact files to touch, and the test that proves it. Delete this file (or move it to
`docs/decisions/`) once every PR below is closed.

**What this plan does NOT do:** predict a settled price, hide or discount a launch
price, change any stored value, or exclude launch-window holdings from portfolio totals.
Values stay live; what changes is their framing and which *derived* systems may consume
them.

---

## Rules for every agent working from this plan (read before starting ANY PR)

1. **Ask the operator how to run the PR — every time, for every PR.** Before you edit
   anything, ask:
   > "PR N (<title>): run it as **(a) Agent-Teams** (I lead, delegate to an IC agent,
   > verify, and pause for landing decisions) or **(b) handle it directly** in this
   > session?"

   Wait for the answer. A previous PR's choice does not carry over.
2. **Then ask the PR's decision gates.** Each has a recommendation. If the operator says
   "go with the recommendation", record that in the PR description and in the
   decisions log below.
3. **Add your own block to `AGENT_STATUS.md`** (named `price-discovery-pr<N>-<slug>`),
   keep `Updated:` current, and tick the PR's line in the `new-release-cooling-off`
   umbrella block when done.
4. **Branch from `main`, one branch per PR** (`price-discovery/pr<N>-<slug>`). Never push
   to `main`. Never run `supabase db push` or `supabase secrets set`.
5. **Use your reserved migration number.** On 2026-12-01 the highest numbers on any
   branch were `20261087000000` (PR #120) and `20261091000000` (PR #119). If yours is
   taken when you start, take the next free number and note it in `AGENT_STATUS.md`.

   | PR | Reserved migration |
   |---|---|
   | PR 3 | `20261100000000` (phase helpers + delta gate) |
   | PR 4 | `20261101000000` (alert pause) |
   | PR 5 | `20261102000000` (observed-since function) |
   | PR 6 | `20261103000000` (corroboration + outliers) |
   | PR 7 | `20261104000000` (deal finder) |
   | PR 8 | `20261105000000` (digest baselines) |

6. **Prod is read-only for you.** Measure with SELECTs only:
   ```sh
   supabase db query --linked --project-ref hfkjjzgueqljzosatjhd "<select …>"
   ```
7. **Restate verbatim.** Every `create or replace` of an existing function or view copies
   the **latest** body (check open PRs too — see "Composition" below) and changes only
   what this plan names. A parallel restate silently drops the other side's change.
8. **Invariant #7:** update `CLAUDE.md` (one short row at most), the relevant
   `docs/*.md`, and `docs/COMPLETED_FEATURES.md` in the same PR.
9. **Re-measure before you build.** Numbers below are from 2026-12-01. If a finding no
   longer reproduces, say so in the PR and stop.

---

## The measured evidence (prod, 2026-12-01, read-only)

Scratch SQL: `/tmp/cool/` (`p2.sql`/`p2.tsv`, `p3.sql`/`p3.tsv` decay curves; `corr*.sql`
corroboration by age; `soldset.sql` sold-side by age bucket).

| Finding | Number |
|---|---|
| Singles (TCG market ≥ $1) at day 30, vs their day-60 price | **1.16–1.55×** |
| Singles within ±10% of day-60 | ~**day 45** (chase, top decile) / ~**day 60** (all) |
| Sealed at day 0, vs day-60 | **1.5–1.8×** (`ME: 30th Celebration` all-sealed median 1.79× at d0, 1.13× at d30, 1.10× at d45) |
| Sealed within ±10% | **day 14–45**; premium sealed (Pokémon Center ETBs) up to **60** |
| PriceCharting singles uncorroborated vs TCG, days 0–7 | **38%** (vs **1–8%** in every later bucket) |
| Week-1 sales vs settled price | **2–5×** |
| Sealed sold side (PriceCharting, Browse) vs TCG | agrees at **all** ages |
| ME05 Pokémon Center ETB | **$466.58** on release day → **$131.24** by day 5 (lead spot-checked) |
| ME07 sealed | on presale now, **no label** (the current pill skips sealed) |

**Sample-size caveats (read these before you quote a number):**
- **n = 4 expansions + McDonald's 2026.** `tcgplayer_price_snapshots` starts 2026-04-29.
- **Only ME06 launched after the 2026-09-22 gate fix** (`20261070000000` + the 14-day
  plausibility relaxation), and it is **25 days old**. Every earlier set's launch window
  is partly contaminated by the freeze (stale presale prices held for days), so the
  curves above overstate the early-day ratios for those sets by an unknown amount.
- McDonald's 2026 tiers have n = 1–14 cards; treat its curve as an anecdote.
- Top-decile sealed is **n = 3** products.
- **This corrects an earlier claim.** The 2026-09-22 measurement said sealed was
  **1.01×**. That figure is cited in `tcgPriceBasis.ts:83-85`,
  `docs/decisions/LAUNCH_WINDOW_PRICE_FREEZE.md` ("Sealed is 1.01×"), and comments at
  `HomePage.tsx:196` and `SetsDirectoryPage.tsx:387`. It was n = 1 set, measured inside
  the freeze. The new number is 1.5–1.8×. PR 1 corrects the code comments.

**Re-measure on or after 2027-01-05**, when ME06 reaches day 60 (it released 2026-11-06).
That is the first full post-fix launch window. Re-run `/tmp/cool/p2.sql` with ME06 added,
and adjust the window constants if the ±10% day moves by more than a week. Every window
constant below is **provisional** until then.

**Prod numbers still to measure.** CLI access to the project failed during authoring
(account permissions), so these are open. Run before PR 3:
- `/tmp/pd/a.sql`: cards per phase today, by set and type.
- `/tmp/pd/b.sql`:
  - b1: rolling-date suspects;
  - b2: observed sales in launch week vs later;
  - b3: Hot 24 / outliers / deals / alerts / holdings currently in-window;
  - b4: delta-gate reach;
  - b5: window cards already parked dormant.

**Measured 2026-12-02 (prod, read-only; `/tmp/pd/a.sql`, `b1.sql`–`b5.sql`):**
- **a (phases today):**
  - ME06: Delta Reign: 141 singles + 23 sealed in `discovery`, day 26.
  - McDonald's Promos 2026: 15 singles in `discovery`, day 26.
  - ME07: Flowing Fists: 22 sealed in `presale`, release 2027-02-06, day −66.
  - Nothing is in `launch_week` today.
- **b1 (rolling-date suspects): clean.** The only presale/launch-week set is ME07 (unpinned, first seen 2026-11-20, 66 days out), so no `rolling_suspect`. PR 3 is not blocked on this.
- **b2 (observed sales by age at sale): zero presale or launch-week observed sales in any set** (ME04, ME05, 30th Celebration, Classic Collection, ME06). PR 5's observed-comp rule has **no measured effect today**, as anticipated. Ship it anyway, since #119 is growing observed volume. Days 8–59 singles sold at a median 1.23× (ME06) to 3.01× (ME05) of today's TCG market.
- **b3 (in-window cards on derived surfaces now):**
  - Hot 24 and hot sealed movers: 0 of 24/25.
  - Outlier queue: 4 `presale` (ME07 sealed) + 1 `discovery`, of 334.
  - Deals: 0 in launch week, 2 in `discovery`.
  - Alerts: 0 in-window.
  - Holdings: 0 in-window.
- **b4 (delta-gate reach): 101 (card, finish) pairs currently produce a non-null delta and would be NULLed. 0 are in Hot 24 or hot sealed.** Most are **not** recent sets:
  - ME05 (day 138): 61 pairs;
  - 30th Celebration (day 77): 17;
  - ME06: 16;
  - ME07: 4;
  - McDonald's: 3.

  Follow-up (`/tmp/pd/b4_detail.sql`): for these pairs **both legs are launch-period snapshots**:
  - ME05: old leg day 0–7, new leg day 5–22;
  - 30th Celebration: new leg ≤ day 14;
  - none changed in the last 48 h, except 3 ME07 presale pairs.

  These cards haven't changed price since, so today's stored delta is a launch-period move. It has been displayed as "today's change" for months (the open change-only "24h delta" issue). Gating these is correct, not an overreach, and B.4's rule stands as written.
- **b5 (in-window cards already dormant):**
  - **ME06 sealed: 15 of 23 already parked dormant** (empty streak ≥ 3) at day 26.
  - ME06 singles: 1 of 141.
  - **ME07 presale sealed: 16 of 22 have an empty streak of 1–2** and will park for 365 days before they even release, unless PR 5's dormancy rule lands first.

  PR 5's rule does not un-park cards that are already dormant. Un-parking the 15 would be a one-off data change and needs operator approval.

---

## Definitions and the window constants

**Release date.** `pokemon_card_images.set_release_date` (`date`). The override is
**already applied to that column**: `trg_apply_set_release_date_override`
(`20261024000000`) rewrites it on every insert/update from `set_release_date_override`,
and a row pinned to NULL forces NULL. So "override first, else `set_release_date`" means
simply "read the column" in SQL and TS. Only the catalog ingest resolves the override
itself (`resolveGroupReleaseDate()`, `_shared/listing/tcgcsv_product.ts:347`), because
it works at the group level before the write. NULL means no phase: silence, the
standing convention.

**Sealed.** Blank `card_number`. This is the definition every layer already uses:
- `isSealedProduct()` in `CardPricingPanel.tsx`;
- `isSealedProduct()` in `_shared/listing/market_comps.ts:177`;
- the hot-sealed-movers predicate in `finalize_listing_catalog_generation_bump()`.

Do not use `sealed_product_excluded()` here. The phase only picks the window length,
and a no-number code card getting the 45-day window is harmless.

**Day N.** Whole **UTC calendar days**: `as_of_date − release_date`. Day 0 is release
day. This deliberately replaces `isNewReleaseDate()`'s elapsed-milliseconds comparison
(`tcgPriceBasis.ts:112`), which drifts by a few hours against SQL's `current_date`
(UTC on Supabase).

**Phases** (`price_discovery_phase`):

| Phase | Rule | Used by |
|---|---|---|
| `presale` | N < 0 | display ("Presale"); every launch-week protection |
| `launch_week` | 0 ≤ N ≤ 7 | display; **all protections** (B.2–B.7) |
| `discovery` | 8 ≤ N < 60 (singles) / 8 ≤ N < 45 (sealed) | display only, plus deal labelling |
| `settled` | otherwise | nothing changes |
| `null` | no release date | nothing changes |

"In launch week" below always means `presale` **or** `launch_week`.

**Why protections key on launch week and labels key on the discovery window.** The
data separates the two. The things that break in days 0–7 do not break later:
- corroboration fails 38% of the time, versus 1–8% later;
- week-1 sales run 2–5× the settled price;
- presale anchors like the $466 → $131 ETB.

In days 8–60 the TCG price is still 1.16–1.55× high, but it is *consistently* high.
Corroboration bands (≥ 1.5× before "near") and the outlier band (4×) absorb that. So
quarantining the whole discovery window would cost Hot 24, alerts and deals seven weeks
of every new set for little protection. The one exception is the observed comp (B.2),
whose 90-day window keeps launch-week sales in the median until day 97.

### Constants (provisional; one source of truth per layer)

| Constant | Value | TS frontend | Edge (Deno) | SQL |
|---|---|---|---|---|
| Launch week, last day | 7 | `LAUNCH_WEEK_LAST_DAY` | `LAUNCH_WEEK_LAST_DAY` | `price_discovery_launch_week_last_day()` |
| Singles window | 60 | `PRICE_DISCOVERY_SINGLES_DAYS` | `PRICE_DISCOVERY_SINGLES_DAYS` | `price_discovery_window_days(false)` |
| Sealed window | 45 | `PRICE_DISCOVERY_SEALED_DAYS` | `PRICE_DISCOVERY_SEALED_DAYS` | `price_discovery_window_days(true)` |

- **TS frontend:** new `listing-admin/src/priceDiscovery.ts`. It must be pure and
  dependency-free (no Supabase import), because `CardPricingPanel.tsx` is shared with the
  public-pages Astro build through the `@listing-admin` alias. It exports the constants,
  `priceDiscoveryDay(releaseDate, asOf)`, `priceDiscoveryPhase(releaseDate, isSealed,
  asOf)`, `inLaunchWeek(phase)`, and `priceDiscoveryBadge(phase, day)`.
- **Edge:** new `supabase/functions/_shared/listing/price_discovery.ts`, the same API
  minus the badge. Consumed by the sold worker (PR 5).
- **SQL** (`20261100000000`): the three constant functions above, plus
  `price_discovery_day(p_release date, p_as_of date)` and
  `price_discovery_phase(p_release date, p_is_sealed boolean, p_as_of date)`. All are
  `language sql immutable parallel safe`, **SECURITY INVOKER**, and read no table, so
  invariant #9 does not apply. That is the same posture as
  `low_value_price_threshold_cents()` (`20260930000000`). `p_as_of` is explicit, which
  keeps them immutable and fixture-testable; callers pass `current_date`.

**Parity test (three-copy sync, same shape as the finish tri-sync and #120's
corroboration fixture):**
- `__tests__/fixtures/priceDiscoveryCases.json` holds about 30 hand-derived cases:
  `{release_date, as_of, is_sealed, expected_day, expected_phase}`. They cover:
  - every boundary (N = −1, 0, 7, 8, 44, 45, 59, 60);
  - sealed vs single at day 50;
  - a NULL release;
  - a leap-day span;
  - an `as_of` the day before release.
- `__tests__/listingPipeline/priceDiscoveryParity.test.ts` (Jest) runs **both** TS
  copies over the fixture. It also asserts the constants are equal across the two
  modules.
- `__tests__/integration/priceDiscovery.integration.test.ts` (opt-in DB project) runs
  SQL `price_discovery_phase` / `price_discovery_day` over the same fixture.
- Add the three locations to `CLAUDE.md`'s invariant list? **No.** Invariant #4 is
  finish-specific. Put the sync note in each file's docblock and in `docs/BACKEND.md` /
  `docs/FRONTEND.md`, exactly as #120 did for corroboration.

### Existing constants

- **`NEW_RELEASE_WINDOW_DAYS = 30`** (`listing-admin/src/tcgPriceBasis.ts:87`; used by
  `isNewReleaseDate` :105, `NEW_RELEASE_BADGE` :120, `tcgPriceBadges` :145–158,
  `collection/collectionMetrics.ts:22,371,413-417`, `ValueConfidenceBanner.tsx:5,126,165`).
  **Retire it in PR 1.** `priceDiscovery.ts` replaces it. Delete `isNewReleaseDate`,
  `NEW_RELEASE_BADGE` and the re-export at `collectionMetrics.ts:371`. Do not keep an
  alias: two names for two different windows is the confusion the 2026-09-22 docs IC
  already had to untangle.
- **`CATALOG_RELEASE_WINDOW_DAYS = 14`** (`_shared/listing/tcgcsv_product.ts:302`). **Leave
  it alone.** It is the ingest plausibility gate's relaxation window. It answers a
  different question ("may a ~90% overnight move land?"), and its 14 days were set
  against the gate's own failure mode. Its docblock should gain one line pointing at
  `price_discovery.ts`, saying the two windows are deliberately independent (PR 3).

---

## A. Display — more informative, not less

Every display change lives in PR 1 or PR 2. Neither has a migration, and both are
independent of #120.

### A.1 Lead with the latest price and recent dated sales

| Surface | Current | New (phase ≠ settled/null) | Files | Test |
|---|---|---|---|---|
| Card detail · Market Overview, eBay Sold card | Headline = `average_price_cents` (the observed 90-day median, the PriceCharting aggregate, or the Browse estimate); sub-line "N verified sales" (`CardPricingPanel.tsx:268-337`). `most_recent_sold_price_cents` / `_end_at` are selected and typed (:45-58) but **never rendered**. | When `most_recent_sold_end_at` is within 14 days, the headline is the **last sale** (`$X · last sale, 3 days ago`) and the average drops to a second line: `Median $Y · N sales (90 days)`. With no dated sale (PriceCharting and Browse publish no date, `market_sold_comps_ingest_card.ts:763-766`), keep the value but label it. PriceCharting: `PriceCharting aggregate — can't be split by date`. Browse keeps its existing estimate badge. Settled cards are byte-identical to today. | `CardPricingPanel.tsx` (+ new pure helper `soldHeadlineFor(row, phase, now)` in `priceDiscovery.ts`) | `priceDiscovery.test.ts`: headline selection for observed with recent sale / stale sale / PriceCharting / browse / settled. `CardDetailPage.test.tsx`: renders "last sale" in-window and the median when settled. |
| Card detail · Research tabs, "Sales" | `SalesVelocityStats` (7/30/90-day **counts** only) from `market_observed_sales` (`CardDetailPage.tsx:351-372`, selects `quantity, observed_at`) | In window: a **Recent sales** list above the counts. It shows the last ≤ 10 observed sales (date, finish, price), tagging any from days 0–7 `launch week` (and before day 0 `presale`). Widen the existing select to `quantity, observed_at, price_cents, card_type, method`. `market_observed_sales` is already anon-readable (`20260810000000`). `ResearchTabs` gains an optional `initialTabId`. In window, with ≥ 1 sale, the Sales tab opens first (otherwise free/anon users land on a paywall). | `CardDetailPage.tsx`, `SalesVelocityStats.tsx` (or new `RecentSalesList.tsx`), `ResearchTabs.tsx:28` | `ResearchTabs` test for `initialTabId`; `RecentSalesList` test for tags and ordering |
| Card detail · TCGplayer card | Market/Low/High/Direct tabs, chip in the card head | Unchanged numbers. The chip moves to the section head (A.2). The movement line is A.3. | `CardPricingPanel.tsx` | — |
| Catalog tiles (`CatalogGrid.tsx:372-377`, `:671-676`) | "New release" on singles only. **Sealed mode gets no badge at all** (`!isSealedMode` gate, which also hides "Asking" on sealed tiles). | The A.2 chip on singles **and sealed**. Drop the `!isSealedMode` short-circuit (keep the price-present gate) and pass `isSealed` so the 45-day window applies. Numbers are unchanged. Delta chips disappear during launch week automatically (B.4). | `CatalogGrid.tsx` | `CatalogGrid.test.tsx`: sealed tile in window shows the chip; a sealed presale tile shows "Presale"; a settled tile shows none |
| `/collection` | `new-release` ConfidenceBand (singles only, `collectionMetrics.ts:413-417`); 1-bar "new release" glyph (:605); banner segment + caveat (`ValueConfidenceBanner.tsx:126,165`) | Rename the band `price-discovery`. It applies to sealed (45 d) and singles (60 d). Glyph label `price discovery`. Banner copy (calm): "**$X is in price discovery** — from sets released in the last 60 days (sealed: 45). New-release prices move quickly; these update nightly." Values are unchanged (`blend`/`combine`/`gradedUnitValueCents` stay byte-identical; `portfolio-snapshot` untouched). Day-over-day and the chart are A.5. | `collection/collectionMetrics.ts`, `ValueConfidenceBanner.tsx`, `HoldingsList.tsx` / `SealedHoldingsList.tsx` glyph labels | `collectionMetrics.test.ts`: sealed line in window → `price-discovery`; day 60 single → `market`; day 45 sealed → `market`. Totals unchanged (snapshot of `valueConfidence().totalCents` before/after). |
| HomePage latest-release feature (`LatestSetCarousel`, `HomePage.tsx:327`) | "New release" pill per tile, singles only; sealed suppressed (`HomePage.tsx:196`) | The A.2 chip per tile (sealed included), plus one set-level chip beside the release date in the feature header. The sealed query filters `set_release_date <= today` (`HomePage.tsx:362,378`), so presale sealed never appears here. That is fine: it is labelled where it does appear. | `HomePage.tsx`, `LatestSetCarousel.tsx:97-104` | `HomePage.test.tsx` / `LatestSetCarousel.test.tsx` |
| `SetsDirectoryPage` (Latest / Upcoming / Past tiles; drill-in carousel) | No set-level label; carousel sealed suppressed (`SetsDirectoryPage.tsx:387`) | Set tile chip: "Presale" on Upcoming tiles, `Price discovery · day N` on Latest tiles in window (singles window, since a set tile is a set). The carousel follows LatestSetCarousel. | `SetsDirectoryPage.tsx` | `SetsDirectoryPage.test.tsx` |
| Public SEO page (`public-pages/src/pages/card/[id]/[slug].astro`) | The page body renders `CardPricingPanel` (so it gets A.1/A.2 for free). The **meta description says `TCGplayer market $X.`** (:89) and the **JSON-LD `AggregateOffer` emits low/high** (:115-125), with no caveat. This is the known gap the 2026-09-22 docs IC flagged. | Meta: `presale` → `TCGplayer presale price $X.`; `launch_week`/`discovery` → `TCGplayer price $X (price discovery, day N — new-release prices are still settling).`; settled → unchanged. JSON-LD: **omit `offers`** while `presale` or `launch_week`. Search engines cache snippets for weeks, so a day-0 presale price would be served as "the price" long after it fell. In `discovery`, keep `offers` (the description carries the caveat). The phrase helper goes in `priceDiscovery.ts` (pure) so it is unit-tested, like `soldMetaDescriptionPhrase()`. | `[slug].astro`, `priceDiscovery.ts` (`tcgMetaDescriptionPhrase`) | `priceDiscovery.test.ts` phrase table; an astro build smoke check that `offers` is absent for a launch-week fixture |

### A.2 The chip: "Price discovery · day N"

Replaces `NEW_RELEASE_BADGE` (`tcgPriceBasis.ts:120-124`). It is produced by
`priceDiscoveryBadge(phase, day)` and still rendered through `tcgPriceBadges()`, which
stays the one call site so every tile keeps its existing order: discovery chip, then
"Asking".

| Phase | Label | Title (tooltip) |
|---|---|---|
| `presale` | `Presale` | "Not released yet — this is a presale price. Prices usually move once the product is in hand." |
| `launch_week` / `discovery` | `Price discovery · day N` | "Released N days ago. New-release prices move quickly while the market finds its level — we show the latest prices and recent sales as they come in." |
| `settled` / `null` | — | — |

- **Calm, not a warning:** no ⚠, no "inflated", no "settles lower". Use the neutral
  badge variant, not the `--estimate` variant the Asking badge uses. On narrow tiles,
  shorten to `Day N` with the full label in `title`/`aria-label` (decision gate 1.3).
- **Sealed is included.** `tcgPriceBadges(..., { isSealed })` now selects the 45-day
  window instead of suppressing.
- **Card detail:** one chip per card in the Market Overview section head
  (`cd-section-head-right`), not per finish. The phase is a card property. "Asking"
  stays per finish.
- Rename `tcgPriceBadges`' `setReleaseDate`/`isSealed` options in place. Keep the
  function name, since public-pages imports it indirectly.

### A.3 Movement since release

**Release-week reference price**, per finish: the **median of the 8 daily in-effect
prices for days 0–7**. "In effect" means the latest `tcgplayer_price_snapshots.
market_price_cents` row with `ingested_at` before the end of that UTC day, carrying
presale snapshots forward. Snapshots are change-only
(`insert_tcgplayer_snapshots_if_changed`), so carry-forward is required, not optional.
The median resists the one-day spike (the $466.58 ETB on day 0). The peak would
exaggerate the drop, and day 0 alone would be one noisy number.
- During days 1–7, the reference is the median of days 0..N−1 and the copy says "since
  release".
- From day 8, the copy says "since release week".
- Day 0 and presale show no line.
- No line when there is no snapshot before the end of day 7, for example sub-99¢ cards
  (low-value snapshot exclusion, `20260913000000`) or cards added later.

**Copy:** `Down 38% since release week ($466.58 → $131.24)`, or `Up 12% …`. "Today" is the
current TCG primary price for that finish (the same number the card shows). Shown in the
TCGplayer card while in window only. After the window the history chart tells the story.

**Data:** a pure `releaseWeekReferenceCents(snapshots, releaseDate)` in `priceDiscovery.ts`,
and a hook `useReleaseMovement(cardId, releaseDate)`. The hook makes one query:
`tcgplayer_price_snapshots` for the card with `ingested_at < release + 8 days`, ordered
desc, limit 200. That table is anon-readable since `20260810000000`. The price-history
paywall is UI-level by explicit decision, so a single derived number does not breach it.

**Tier gating:**
- **Free/anon:** the one-line movement figure (decision gate 2.1, recommended: show).
  The chart stays behind `PaidFeatureLock` as today (`CardDetailPage.tsx:868-879`).
- **Paid:** `PriceHistoryChart` (Recharts) gains `releaseDate` + `isSealed` props. It
  draws a `ReferenceArea` for launch week (days 0–7, darker), a lighter one for the rest
  of the discovery window, and a `ReferenceLine` labelled "Release" at day 0. Presale
  points sit left of the line. Only drawn when the chart's x-range intersects them.

Tests: `priceDiscovery.test.ts` covers the reference median (carry-forward across
unchanged days, presale carry-in, a missing day 0, sub-99¢ → null) and the copy table.
`PriceHistoryChart.test.tsx` checks the reference areas render when `releaseDate` is
in-range and are absent otherwise.

### A.4 No predicted settled price

Nothing in this plan estimates where a price will land: no "expected settled",
no decay-curve projection, no "fair value". The A.3 line is descriptive (what happened
since release). Reviewers should reject any copy that implies a forecast ("will settle",
"typically drops to").

### A.5 Portfolio: values stay live, the launch period is marked

| Element | Current | New | Files |
|---|---|---|---|
| Hero total, holdings values | live join | **unchanged** (and `portfolio-snapshot` unchanged) | — |
| "Net today" (`PortfolioHero.tsx:67`), `MoversToday` (`MoversToday.tsx:66`), per-holding delta | `netTodayCents(lines)` / `topMovers()` over `line.deltaCents`, which is the TCG delta column | **No frontend change needed.** B.4 NULLs the delta column for launch-week pairs, so these exclude launch-week moves automatically. Add one caption when any held line is in launch week: "N holdings in launch week aren't counted in today's change." | `PortfolioHero.tsx`, `MoversToday.tsx` |
| Value-history chart (`ValueChart.tsx`) and range change (`heroSummary`, `collectionMetrics.ts:741`) | Snapshot totals; no markers | New optional `markers` prop: a shaded band over each **held** set's launch week (and a faint band for its discovery window) when the band intersects the visible range and that set is ≥ 5% of the current total (decision gate 2.2). Tooltip: "ME06: Delta Reign launch week — prices were in price discovery." When the selected range's start falls inside a held set's launch week, the range-change figure gets a footnote: "Range starts during ME06's launch week." Snapshots store totals only, so this is read-time marking from `line.setReleaseDate`, with no schema change. | `ValueChart.tsx`, `PortfolioHero.tsx`, `SealedHero.tsx`, `collectionMetrics.ts` (new pure `launchMarkers(lines, total, range)`) |
| Growth since added (`holdingGrowthPct`, `collectionMetrics.ts:798`) | Value-at-add vs today | When the lot's `market_value_at_add_captured_at` (`20260923000000:34`) falls in that card's launch week, append to `growthSinceAddedTitle()`: "Added during launch week — the value at add was a launch price." The number is unchanged. | `collectionMetrics.ts`, `usePortfolioValuation.ts` (carry `valueAtAddCapturedAt`) |

Tests: `collectionMetrics.test.ts` covers `launchMarkers` (5% threshold, range
intersection, sealed 45-day band) and the growth tooltip. `PortfolioHero.test.tsx` checks
the caption.

---

## B. Protection — keep everything, quarantine launch week from derived systems

### B.1 Snapshots and history: keep everything, segment at read time

**No schema change.** `tcgplayer_price_snapshots`, `market_sold_comp_snapshots`,
`market_observed_sales` and `portfolio_value_snapshots` keep writing launch-window rows
exactly as today. Every quarantine below is a **read-time predicate** on the release
date: `price_discovery_phase(c.set_release_date, <sealed>, current_date)` in SQL, and
`priceDiscoveryPhase()` in TS/Edge. The 2026-09-22 file explains why history must not be
filtered at write time: a frozen card's history *is* its presale history, and dropping
it loses the only record. Nothing here adds a column, a table or a prune job.

### B.2 Observed-sales comps: drop launch-week sales once enough later sales exist (PR 5)

**How it works today** (verified on `origin/main`):
- `tryObservedSoldFallback()` (`_shared/listing/market_sold_comps_ingest_card.ts:155-260`)
  reads one row from `market_observed_sold_summary` for (card, finish).
- That view (latest definition `20261008000000_user_confirmed_sold.sql:52-72`) is the
  **median** (`percentile_cont(0.5)`) of `market_observed_sales.price_cents` over
  `observed_at > now() - 90 days`, with min/max/most-recent/confidence/IQR and
  `user_confirmed_count`.
- The leg accepts it when `sample_size >= 3` **or** `user_confirmed_count >= 1`
  (:180-181), **and** the most recent event is within 30 days (:183-186), **and** the
  `pptSoldAcceptable()` plausibility band against the TCG finish baseline passes
  (:212-246).
- It is first in the chain: observed → PriceCharting → Browse (:1004-1030).

**The defect.** A launch-week sale stays inside the 90-day median until **day 97**. That
is long after the 60-day discovery window, while week-1 sales run 2–5× settled. So the
rule must key on "launch-week events are still in the 90-day window", **not** on the
discovery window.

**New rule** (in the worker only; invariant #1 holds, since the worker stays the sole
writer of `market_sold_comps`):
1. Add `set_release_date` to the worker's card select
   (`market-sold-comps-queue-worker/index.ts:215`) and to `PokemonCardCompSource`.
2. Let `cut = release_date + 8 days` (00:00 UTC, the first instant after launch week).
   If the release date is known, `now >= cut`, **and** `cut > now − 90 days` (the
   summary window still contains launch-week time), read the post-launch-week summary
   instead. Use the new SQL function `market_observed_sold_summary_since(p_card_id uuid,
   p_card_type market_rss_card_type, p_since timestamptz)` (`20261102000000`). It
   returns the same columns as the view, aggregated over
   `observed_at > greatest(p_since, now() - 90 days)`. It is SECURITY INVOKER and reads
   an already anon-readable table. Revoke EXECUTE from public/anon/authenticated anyway
   and grant service_role: it is a worker helper, not an API.
3. **"Enough" = the leg's existing acceptance bar, applied to post-launch-week events
   only**: `sample_size >= 3` or `user_confirmed_count >= 1`, most recent within 30 days.
   If the post-launch summary meets it, it **replaces** the full summary for this pass,
   and the plausibility gate runs on it unchanged. A stricter bar would make step 4's
   launch-inclusive fallback apply *more* often, which is the worse outcome.
4. If the post-launch summary does **not** meet the bar, fall back to today's behaviour
   (the full 90-day summary, launch week included). Having no observed comp at all is
   worse than an inflated one that is labelled (A.2) and kept out of alerts in launch
   week (B.5). Record `raw.launch_week_included = true` on the comp so the
   frontend/outlier panel can say so. `raw` is already a free-form jsonb.
5. During launch week itself (N ≤ 7) the full summary *is* launch week. Use it as today.
6. Applies to sealed and singles alike. Launch week is type-independent, and
   `user_confirmed` "Mark sold" events are included: a hype-week confirmed sale is
   still a hype-week price.

**PriceCharting cannot be filtered.** `tryPriceChartingSoldFallback()` stores a single
current `loose-price` aggregate with no sample and no dates (:745-768). There is no way
to remove launch-week sales from it, and this plan does not try (see Not in scope). Its
launch-week protection is display (A.1 label) plus B.3 corroboration and B.5 alerts.
**Browse** is a current asking-price estimate with no history, so there is nothing to
exclude.

**Dormancy (adjacent, same PR).** In `processSoldFinish`
(`market_sold_comps_ingest_card.ts:1135-1166`), three clean empties park a sub-$50 card
in the 365-day `dormant` tier, and `market_sold_enqueue_newest_release_sets()` then skips
it (`20260909000000`). Presale and launch-week empties are expected ("no one has sold it
*yet*"). Learning "never sells" from them parks fresh cards for a year in exactly the
sets the newest-set enqueuer exists for. **Rule:** an empty result while the card is in
launch week does not increment `consecutive_empty_sold_count` (write the prior value
back). It still records the empty and its next-refresh time. Size it with `/tmp/pd/b.sql`
b5 first.

Tests:
- Jest unit tests on a pure `observedSummaryCut(releaseDate, now)` in
  `_shared/listing/price_discovery.ts` (null when settled-past-97, null when no date,
  the cut instant otherwise).
- An integration test (`__tests__/integration/observedLaunchWeek.integration.test.ts`)
  seeds 3 launch-week sales at 4× and 3 later sales at 1×, runs the leg, and asserts the
  comp equals the later median. Then it deletes one later sale and asserts fallback to
  the full median with `raw.launch_week_included = true`.
- The dormancy streak is unchanged for a launch-week empty and increments for a day-8
  empty.

### B.3 Corroboration: launch week → `cant_tell` (PR 6, requires PR #120 merged)

**Recommendation: launch week only (presale + days 0–7), not the whole discovery
window.** The evidence is the 38% vs 1–8% split. After day 7, disagreement rates are
back in the settled range, so a later `uncorroborated` is real signal (most likely a
wrong match) and should keep its consequences. Making the whole 60 days `cant_tell`
would blind the wrong-match detector on exactly the cards PriceCharting mismatches most
often: new cards whose number is not in the PriceCharting query.

**#120 as written** (branch `sold-source-p1-corroboration`, migration
`20261086000000`):
- `sold_comp_corroboration_class(comp, market, high)` and
  `sold_comp_corroboration(comp, prices_by_finish, card_type)`: both IMMUTABLE, no date
  input.
- TS `soldCompCorroborationFromCents()` / `soldCompCorroboration(comp, cardType, card)`
  and `soldTrustFor()` in `listing-admin/src/soldCompSource.ts`.
- Shared fixture `__tests__/fixtures/soldCompCorroborationCases.json`.
- Consumers: `due_sold_threshold_alerts()`, the appended
  `admin_sold_comp_outliers.corroboration` column, and the trust tier.

**Change (do not edit the immutable functions):**
- **SQL:** a new **STABLE** wrapper, `sold_comp_corroboration_dated(p_comp integer,
  p_prices jsonb, p_card_type text, p_release date, p_as_of date)`. It returns
  `'cant_tell'` when `price_discovery_phase(p_release, false, p_as_of) in ('presale',
  'launch_week')`, else `sold_comp_corroboration(p_comp, p_prices, p_card_type)`. The
  sealed flag is irrelevant because launch week is type-independent. It needs a
  distinct name, not an overload: an overload with defaults invites ambiguous-call
  errors. It is IMMUTABLE if `p_as_of` is passed explicitly. Grants are the same as
  `sold_comp_corroboration`.
- **Callers switch to the wrapper:**
  - `admin_sold_comp_outliers.corroboration`, restated from #120's body, with the
    expression changed in place. That is the same column, the same position and a
    different expression, which `create or replace view` allows.
  - `due_sold_threshold_alerts()`. Redundant with B.5's pause, but kept, so the alert
    gate and the displayed class can never disagree.
- **TS:** `SoldCompBaselineCard` gains optional `set_release_date?: string | null`.
  `soldCompCorroboration(comp, cardType, card, now = Date.now())` returns `'cant_tell'`
  when `inLaunchWeek(priceDiscoveryPhase(card.set_release_date, false, now))`, else the
  existing logic. `soldCompCorroborationFromCents()` is **unchanged** (pure band math).
  `soldTrustFor()` (#120's :733-771) currently calls `soldCompCorroborationFromCents`
  directly. Route it through the launch-week check so the trust meter stops showing
  "Disagrees with TCGplayer market — possible wrong match" on day-3 cards.
- **Fixture:** add optional `set_release_date` and `as_of` to
  `soldCompCorroborationCases.json` cases. Add ≥ 6 cases: an otherwise-`uncorroborated`
  comp at day −1, 0 and 7 → `cant_tell`; at day 8 → `uncorroborated`; NULL release →
  unchanged; a `corroborated` comp at day 3 → `cant_tell`. Neutral is neutral, and
  corroboration never raises a tier. The Jest copy test passes `as_of` as `now`; the
  integration test calls `sold_comp_corroboration_dated` with `p_as_of`. Cases without
  the new fields keep calling the 3-arg function, so #120's existing ~100 cases are
  untouched.

**Keep launch-week disagreement out of wrong-match marking and the outlier queue.**
Verified on `origin/main`: **nothing marks a PriceCharting wrong match automatically
from price disagreement.** The PriceCharting matcher's flags (`card_number_mismatch`,
`console_name_mismatch`, `low_confidence`) are name/number-based
(`pokemon_price_charting.ts`, `market_sold_comps_ingest_card.ts:685-704`). The only
wrong-match path is the operator's bulk RPC `mark_pricecharting_wrong_match_bulk()`
(`20261080000000:308`), driven from the outlier panel. The outlier queue
(`admin_sold_comp_outliers`) is **ratio-based** (`not sold_comp_ratio_ok()`, outside
[0.25, 4.0] × TCG), **not** corroboration-based. So changing corroboration alone would
*not* keep launch-week rows out of it. Hence:
1. Append a column `price_discovery_phase` to `admin_sold_comp_outliers`, after #120's
   `corroboration`. Use `price_discovery_phase(pci.set_release_date, <blank card_number>,
   current_date)`, which needs `pci.set_release_date` / `card_number` carried into the
   `candidate` CTE. Row set, order and WHERE stay unchanged. The digest decides what to
   count (B.7).
2. `SoldCompOutlierPanel.tsx`: a new filter "Hide launch week", **on by default**, and
   the phase shown as a chip on each row. "Select all matching" respects it.
3. `mark_pricecharting_wrong_match_bulk()` **skips** any pair whose card is in launch
   week, reported as `skipped.launch_week`, like today's non-PriceCharting skip. A wrong
   match negative-caches the mapping permanently. Doing that on the strength of a
   hype-week price disagreement is the irreversible version of the mistake.
   `review_sold_comps_bulk()` does **not** skip: a `bad_data` / `confirmed_correct`
   verdict is pinned to the value and lapses when the comp changes.
4. `admin_sold_comp_outlier_facets` (expanded `select *` at creation) needs no change
   unless the panel wants a phase facet. If it does, restate it in the same migration.

Tests:
- The fixture cases above.
- `SoldCompOutlierPanel.test.tsx`: launch-week rows hidden by default, and
  "Wrong match" disabled when a launch-week row is selected.
- An integration test: the bulk RPC skips a launch-week pair and reports it.

### B.4 Hot 24, price deltas, "% change" (PR 3)

**Where it is computed today:**
- `refresh_tcgplayer_price_deltas()` (latest: `20261070000000:96-222`) computes each
  (card, finish) delta from its two newest `tcgplayer_price_snapshots` and writes:
  - `tcgplayer_delta_{normal,holo,reverse_holo}_cents`;
  - `tcgplayer_card_max_abs_price_delta_cents`;
  - `tcgplayer_card_price_delta_sign`.
- It already NULLs a freeze-spanning pair (`spans_freeze`).
- `finalize_listing_catalog_generation_bump()` (both overloads; latest
  `20260711000000:87-422`) calls it first. It then ranks
  `pokemon_card_images_with_market_activity` by `max_abs` into:
  - `dashboard_hot_movers` (top 24, singles);
  - `dashboard_hot_sealed_movers` (25);
  - `dashboard_hot_sealed_movers_by_category`.
- It then writes `dashboard_hot_mover_entries` (the `hot_mover_enter` alert feed) and
  enqueues new entrants at sold priority 99.
- Every "% change" / delta chip in the app reads those columns:
  - `catalogTile.ts`, `Top24Carousel.tsx`, `SearchPage.tsx`;
  - `collection/MoversToday.tsx`, `HoldingsList.tsx`, `SealedHoldingsList.tsx`;
  - `alerts/alertsModel.ts`, `useCollectionQuickView.ts`.

**Gate: one predicate in one function**, the same design argument as the freeze guard
(filtering in `finalize` would mean restating both ~160-line overloads). In
`refresh_tcgplayer_price_deltas()`, restated verbatim from `20261070000000`:
- Add `c.set_release_date` and `c.card_number` to the `pairs` CTE via a join to
  `pokemon_card_images c on c.id = l.pokemon_card_image_id`.
- Add `old_in_launch_week := c.set_release_date is not null and p.ingested_at <
  (c.set_release_date + 8)::timestamptz`. The pair's OLD leg is a presale or launch-week
  price.
- Gate the three CASE arms on `not spans_freeze and not old_in_launch_week`.

Consequences:
- **Presale and launch-week moves never enter Hot 24, the sealed movers,
  `dashboard_hot_mover_entries` (so `hot_mover_enter` alerts), the priority-99 enqueue,
  the delta chips, "Net today" or `MoversToday`.** A NULL delta, not 0: we are
  withholding a claim, not asserting "no change".
- **Self-limiting with no time constant.** Snapshots are change-only, so the first delta
  after launch week is NULL until a card has **two** snapshots dated ≥ day 8. A card
  whose price changes on day 9 against a day-5 price shows no delta. That move *is*
  launch decay. Deltas resume on the next change.
- **Composes with the freeze guard.** The two predicates are independent and OR'd into
  NULL. A newest set recovered from a freeze on day 6 (the `ME: 30th Celebration` shape)
  is NULLed by both, with no double-counting and no ordering dependency. The
  `catalog_group_freeze_recovery` marker's no-prune rule is unaffected.
- **Rolling-date risk.** A group with a rolling bogus `publishedOn` not pinned by
  `set_release_date_override` would read as day 0 forever. Its deltas would be NULL
  forever, and it would be labelled and alert-paused forever too. Today's protection is
  the digest's `suspicious_release_dates` WARN (`20261045000000`/`20261046000000`/
  `20261076000000`) plus a one-row override. Run `/tmp/pd/b.sql` b1 before landing: any
  unpinned set dated within 2 days of today must be explained or pinned first.
- **Performance.** `ranked` stays MATERIALIZED and unchanged. The extra join is ~32k
  catalog rows against `pairs`. Compare `catalog-finalize` timing in `ingest_run_log`
  before and after, and run `explain analyze` on a local copy.

Tests (`__tests__/integration/priceDeltaLaunchGate.integration.test.ts`):
- A card released 3 days ago with two snapshots → delta NULL.
- Released 20 days ago, old snapshot on day 5, new on day 12 → NULL.
- Old snapshot on day 9, new on day 12 → real delta.
- Presale (release in the future) → NULL.
- A freeze-spanning settled card → still NULL (regression).
- A settled card → unchanged.
- Run `finalize` and assert no launch-week card is in `dashboard_hot_movers` or
  `dashboard_hot_mover_entries`.

### B.5 Alerts: pause during launch week (PR 4)

| Alert | Evaluator | Gate |
|---|---|---|
| `sold_above` / `sold_below` | `due_sold_threshold_alerts()`: latest on main `20261074000000:87`; **#120 restates it** in `20261086000000` | Add `and not (public.price_discovery_phase(c.set_release_date, (c.card_number is null or btrim(c.card_number) = ''), current_date) in ('presale','launch_week'))`. `c` is already joined. |
| `hot_mover_enter` | `due_hot_mover_alerts()` (`20260711000000:49-76`), joined to `dashboard_hot_mover_entries` | **No change.** B.4 keeps launch-week cards out of the entries table, so this pauses by construction. (Prod had **0** `hot_mover_enter` subscriptions on 2026-09-22.) |
| `graded_sold_above` / `graded_sold_below` | `due_graded_sold_alerts()` (`20260725000000:74`) | Same predicate on `c` (graded rows are singles; pass `false`). Graded launch-week sales are rare (grading turnaround is longer than a week), so those that exist are pre-graded or hype slabs. Pausing costs nothing (decision gate 4.1). |

**Paused, not dropped.** These are predicates on the *evaluator*, not deletes. An alert
whose condition still holds on day 8 fires then: `due_sold_threshold_alerts`'s re-fire
gate needs a comp snapshot newer than `created_at` / `last_triggered_at`, which the
worker keeps writing through launch week. Alert *creation* is not blocked. A user can
subscribe on day 2. The `PriceAlertsPanel` create form shows one line in launch week:
"Alerts for this card start after its launch week (day 8)."

**Composition with #120.**
- If **#120 lands first**, PR 4 restates `due_sold_threshold_alerts()` from
  `20261086000000`'s body.
- If **PR 4 lands first**, it restates from `20261074000000`, and #120 must rebase its
  restate onto PR 4's body (rule 7). Tell the #120 owner when PR 4 merges.

Either order works because the two predicates are independent conjuncts.

Tests: `__tests__/integration/alertsLaunchWeek.integration.test.ts` checks each of the
three evaluators against a launch-week card (no row), a day-8 card (row), and a deferred
alert that fires on day 8. `PriceAlertsPanel` test for the hint line.

### B.6 Deal finder (PR 7)

**Recommendation: hide presale and launch week; label the rest of the discovery
window.**

**Hide.** In launch week both anchors are hype prices: the TCG market (often a presale
number, 1.5–2.5× settled) and the comp (week-1 sales 2–5× settled, or a PriceCharting
aggregate of them). "≥ 20% under both" (`20261073000000`) is then still above the
settled price. That is the known trap, and `/deals` is the affiliate surface, so a fake
deal there costs trust *and* sends a buyer to overpay.

**Label.** From day 8 the TCG anchor is still 1.16–1.55× high at day 30, so a "20% under
TCG" deal is roughly *at* settled. Not a fake, but not the claim the page makes either.
Show the A.2 chip on `DealCard` with the tooltip: "Prices for this set are still
settling — compare against recent sales."

**Implementation:**
- Restate `market_deal_finder` from **`20261079000000`** (its latest, which carries PR 8's
  PriceCharting exemption) with one added predicate: `and not
  (public.price_discovery_phase(pci.set_release_date, (pci.card_number is null or
  btrim(pci.card_number) = ''), current_date) in ('presale','launch_week'))`.
- Append one column at the END, `set_release_date`, so `DealCard` can compute the chip
  without a second query. The view is anon-readable and security_invoker, and
  `price_discovery_phase` reads no table, so anon can evaluate it.
- Leave `market_comps_next_deal_cards()` and `admin_deal_coverage` alone. They are
  deliberately source-agnostic supersets, and newest sets keep their BIN-crawl priority.
- Copy: `DealsPage.tsx` / `alerts/DealsTab.tsx` gain one sentence: "Sets in their first
  week aren't shown — launch prices aren't a fair baseline yet."

Alternative (decision gate 7.1): hide the whole discovery window. That loses ~7 weeks of
newest-set deals for a claim that is roughly true after day 8.

Tests: extend `__tests__/integration/markSold.integration.test.ts` (it already asserts
view behaviour) with a launch-week listing (absent), a day-10 listing (present, with
`set_release_date`), and anon still able to select. `DealCard.test.tsx` checks the chip.

### B.7 Data-health digest and analytics baselines (PR 8)

Checks in `run_data_health_digest()` (latest on main `20261085000000`; **#119 restates it
in `20261091000000`**) that launch-window data trips:

| Check | Why launch week trips it | Change |
|---|---|---|
| `outlier_growth` (WARN when `outlier_count` rises > 5 day-over-day, :712-716; count at :243-246 from `admin_sold_comp_outliers`) | Every launch adds a burst of launch-week comps outside [0.25, 4] × a presale TCG anchor. | Count only rows whose `price_discovery_phase` (B.3 column) is not `presale`/`launch_week`. Add the excluded count as a metric, `outliers_launch_week`. |
| `sold_comp_guard_rejections` 24h metric (:248-250) and the Admin guard-rejection stats (`admin_guard_rejection_stats`, `20260921000000`) | The write guard rejects launch-week observed comps against an inflated or deflating TCG baseline. That reads as guard calibration noise. | Metric: add `guard_rejections_24h_launch_week` alongside it (no WARN keys on it). Stats view: append a `launch_week` boolean column so the Admin panel can split it. Do not drop rows. |
| `stale_ratio_climb`, `snapshot_gap`, `catalog_failed_groups`, `deal_coverage_low`, `sold_source_silent`, `suspicious_release_dates`, `hot_movers_stale`, #119's observed-sales metric | Checked: none of these compare launch-window prices to a baseline. `catalog_failed_groups` is already covered by the 14-day gate relaxation. `deal_coverage_low` is computed over the source-agnostic eligible set, which B.6 does not change. | **No change.** |

Conflict rule (same as DATA_AUDIT_FIX_PLAN PR 5): **PR 8 is the only PR in this plan
allowed to restate `run_data_health_digest()`**. Restate from the newest body on main
when you start (`20261091000000` if #119 has landed, else `20261085000000`). If #119 is
still open, wait or coordinate. Never restate from a stale body.

Tests: an integration test seeds one settled outlier and three launch-week outliers,
runs the digest twice, and asserts `outlier_count` moved by 1 and
`outliers_launch_week` = 3.

---

## Composition

### With PR #120 (sold-source corroboration, NOT merged as of 2026-12-01)

| This plan | Depends on #120? | If #120 lands first | If this lands first |
|---|---|---|---|
| PR 1, PR 2 (display) | No | — | — |
| PR 3 (delta gate) | No | — | — |
| PR 4 (alert pause) | No | restate `due_sold_threshold_alerts` from `20261086000000` | restate from `20261074000000`; #120 rebases onto it |
| PR 5 (observed comp) | No | — | — |
| PR 6 (corroboration + outliers) | **Yes: blocked until #120 merges** | build as specified | n/a |
| PR 7 (deals) | No | — | — |
| PR 8 (digest) | Reads the B.3 column, so after PR 6 | — | — |

#120 already exempts `observed` comps from uncorroborated consequences
(`uncorroboratedDemotes()`, operator decision 2026-12-01). B.3's launch-week `cant_tell`
is neutral, so it composes with that exemption trivially: there is nothing left to demote.

### With PR #119 (observed growth, NOT merged)

#119 restates `run_data_health_digest()` (`20261091000000`) and the qty-poll targets
(`20261090000000`). Only PR 8 here touches the digest (see B.7). Qty-poll targets are not
touched by this plan. "Store everything": launch-week observed sales are still
collected.

### With the 2026-09-22 freeze work

- **Freeze-recovery delta guard:** composes (B.4).
- **14-day plausibility relaxation:** untouched (independent window).
- The `new-release` ConfidenceBand and pill shipped in `d6d560d` are replaced by PR 1.
  Add a dated note to `docs/decisions/LAUNCH_WINDOW_PRICE_FREEZE.md`'s "launch decay"
  section pointing here and recording that the sealed 1.01× figure was superseded. Do
  not rewrite the history.

---

## PR overview and sequencing

| PR | Title | Touches | Migration | Can start |
|---|---|---|---|---|
| 1 | "Price discovery" chip, latest-sale-first, public-page caveats | `priceDiscovery.ts` (new), `tcgPriceBasis.ts`, `CardPricingPanel`, `CatalogGrid`, `/collection` band, `LatestSetCarousel`/`HomePage`/`SetsDirectoryPage`, `ResearchTabs`, Sales list, `[slug].astro` | no | **now** |
| 2 | Movement since release + launch markers on charts | `priceDiscovery.ts`, `useReleaseMovement`, `PriceHistoryChart`, `ValueChart`, `PortfolioHero`/`SealedHero`, growth tooltip | no | after PR 1 |
| 3 | Phase helpers in SQL + Edge, parity, delta/Hot 24 gate | `20261100000000`, `_shared/listing/price_discovery.ts`, parity tests, `refresh_tcgplayer_price_deltas()` | yes | after PR 1 (needs the TS copy for parity) |
| 4 | Pause alerts in launch week | `due_sold_threshold_alerts`, `due_graded_sold_alerts`, `PriceAlertsPanel` hint | yes | after PR 3 |
| 5 | Observed comp: drop launch-week sales; launch-week empties don't park dormant | worker, `market_sold_comps_ingest_card.ts`, `market_observed_sold_summary_since()` | yes | after PR 3 |
| 6 | Corroboration launch week → `cant_tell`; outlier column, filter and bulk-RPC skip | `soldCompSource.ts`, fixture, `sold_comp_corroboration_dated`, `admin_sold_comp_outliers`, `mark_pricecharting_wrong_match_bulk`, `SoldCompOutlierPanel` | yes | after PR 3 **and #120 merged** |
| 7 | Deal finder: hide launch week, label discovery | `market_deal_finder`, `DealCard`, deals copy | yes | after PR 3 |
| 8 | Digest + guard-stats baselines exclude launch week | `run_data_health_digest()`, `admin_guard_rejection_stats` | yes | after PR 6 (and after #119 lands or is coordinated) |

**Why this grouping.** Each PR owns one claim:
- PR 1: "this is what a new card is worth right now, and it's new".
- PR 2: "this is how far it has moved since launch".
- PR 3: "this moved overnight".
- PR 4: "this crossed your threshold".
- PR 5: "this is what it sold for".
- PR 6: "this comp disagrees with the market".
- PR 7: "this is a deal".
- PR 8: "the alarm means something".

**Conflict map:**
- PR 1 is the only PR editing `tcgPriceBasis.ts` / `collectionMetrics.ts`' band code.
  PR 2 touches `collectionMetrics.ts` in different functions (`launchMarkers`, growth
  tooltip), so rebase if PR 1 is open.
- PR 3 is the only restate of `refresh_tcgplayer_price_deltas()`.
- PR 4 vs #120 on `due_sold_threshold_alerts()`: see Composition.
- PR 6 vs #120 on `admin_sold_comp_outliers`: PR 6 restates from #120's body, after
  #120 merges.
- PR 7 is the only restate of `market_deal_finder`.
- PR 8 is the only restate of `run_data_health_digest()` (#119 also restates it, so
  coordinate).

---

## PR 1 — "Price discovery" chip, latest-sale-first, public-page caveats

> Ask the operator: **(a) Agent-Teams or (b) direct?** before starting.

- [ ] Re-measure: confirm the ME07 presale sealed and ME06 day count with `/tmp/pd/a.sql`.
- [ ] `listing-admin/src/priceDiscovery.ts`:
  - [ ] constants;
  - [ ] `priceDiscoveryDay`, `priceDiscoveryPhase`, `inLaunchWeek`, `priceDiscoveryBadge`;
  - [ ] `soldHeadlineFor`;
  - [ ] `tcgMetaDescriptionPhrase`.

  Pure, no imports beyond types.
- [ ] `tcgPriceBasis.ts`: delete `NEW_RELEASE_WINDOW_DAYS`, `isNewReleaseDate` and
  `NEW_RELEASE_BADGE`. `tcgPriceBadges` emits `priceDiscoveryBadge` (sealed included,
  45 d). Fix the sealed-1.01× docblock.
- [ ] `CardPricingPanel.tsx`: one card-level chip in the section head; latest-sale-first
  eBay Sold card in window; PriceCharting label.
- [ ] `CatalogGrid.tsx` (both views): drop `!isSealedMode`; sealed chip.
- [ ] `collection/collectionMetrics.ts`: band `new-release` → `price-discovery`, sealed
  included, glyph label. `ValueConfidenceBanner.tsx` copy. Holdings list labels.
- [ ] `LatestSetCarousel.tsx`, `HomePage.tsx`, `SetsDirectoryPage.tsx`: sealed chip,
  set-level chip, Upcoming "Presale". Fix the stale 1.01× comments.
- [ ] `ResearchTabs.tsx` `initialTabId`; Recent sales list; widen the
  `market_observed_sales` select in `CardDetailPage.tsx`.
- [ ] `public-pages/.../[slug].astro`: meta phrase; omit `offers` in presale/launch week.
- [ ] Tests listed in A.1–A.2; `tsc` clean; vitest green; root jest green.
- [ ] Browser pass (logged-out is enough except `/collection`). Check:
  - an ME06 single and an ME07 presale sealed on card detail;
  - catalog tiles at 390 px (chip wrap);
  - the `/sets` Upcoming tile;
  - a signed-in `/collection` banner (the 2026-09-22 pass never saw it).

**Migrations:** none.

**Docs (invariant #7):**
- `docs/FRONTEND.md`: the `tcgPriceBasis.ts` row, a new `priceDiscovery.ts` row, and the
  `collectionMetrics` row.
- `docs/where-to-start.md`.
- The CLAUDE.md "Card detail page" row is unchanged. Add one row: `New-release price
  discovery | listing-admin/src/priceDiscovery.ts, docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md`.
- `docs/COMPLETED_FEATURES.md`.
- A dated note in `docs/decisions/LAUNCH_WINDOW_PRICE_FREEZE.md`.

**Decision gates — ask before coding:**
1. **Chip copy.** Recommended: `Price discovery · day N` / `Presale`, neutral styling,
   with the tooltips in A.2. Alternative: `New · day N`.
2. **Latest sale as headline.** Recommended: only when a dated sale is ≤ 14 days old;
   otherwise the labelled average.
3. **Narrow tiles.** Recommended: `Day N` with the full label in the tooltip/aria.
   Alternative: the full label, wrapped.
4. **JSON-LD.** Recommended: omit `offers` in presale + launch week.

## PR 2 — Movement since release + launch markers on charts

> Ask the operator: **(a) Agent-Teams or (b) direct?** before starting.

- [ ] `releaseWeekReferenceCents()` and the movement copy in `priceDiscovery.ts`.
- [ ] `useReleaseMovement(cardId, releaseDate)` (one snapshot query, TanStack key
  `["release-movement", cardId]`; add it to `docs/FRONTEND.md`'s cache-key list).
- [ ] Movement line in the TCGplayer card (in window, day ≥ 1).
- [ ] `PriceHistoryChart`: `releaseDate`/`isSealed` props, `ReferenceArea` ×2,
  `ReferenceLine`.
- [ ] `collectionMetrics.launchMarkers()`, `ValueChart` `markers`, range footnote in
  `PortfolioHero`/`SealedHero`, launch-week caption on Net today / Movers.
- [ ] Growth-since-added tooltip (`valueAtAddCapturedAt` threaded through
  `usePortfolioValuation`).
- [ ] Tests listed in A.3 and A.5.

**Migrations:** none.

**Docs:** `docs/FRONTEND.md` (cache key, `PriceHistoryChart`, `ValueChart`),
`COMPLETED_FEATURES.md`.

**Decision gates:**
1. **Free/anon movement line.** Recommended: show it. It is one derived number from
   anon-readable data, and the chart stays paid. Alternative: paid only.
2. **Portfolio marker threshold.** Recommended: a held set ≥ 5% of the current total.
3. **Reference definition.** Recommended: the median of the 8 daily in-effect prices for
   days 0–7. Alternatives: the day-0 close, or the release-week peak (both exaggerate).

## PR 3 — Phase helpers in SQL + Edge, parity, and the delta/Hot 24 gate

> Ask the operator: **(a) Agent-Teams or (b) direct?** before starting.

- [ ] Run `/tmp/pd/b.sql` b1 (rolling-date suspects) and b4 (gate reach). Report both to
  the operator **before** coding. Any unpinned rolling set must be pinned or explained
  first.
- [ ] Migration `20261100000000`:
  - [ ] the `price_discovery_*` functions (immutable, invoker, granted to
    anon/authenticated/service_role);
  - [ ] `refresh_tcgplayer_price_deltas()` restated verbatim from `20261070000000` plus
    `old_in_launch_week`.
- [ ] `_shared/listing/price_discovery.ts` (Edge copy); one-line cross-reference in
  `tcgcsv_product.ts`'s `CATALOG_RELEASE_WINDOW_DAYS` docblock.
- [ ] `__tests__/fixtures/priceDiscoveryCases.json`, Jest parity test, DB integration
  test.
- [ ] `priceDeltaLaunchGate.integration.test.ts` (B.4).
- [ ] Measure `catalog-finalize` duration before/after (`ingest_run_log`).

**Land order:** migration first. There is no Edge consumer yet, so order is free. After
apply, call `refresh_tcgplayer_price_deltas()` once by hand (idempotent, as in 2026-09-22)
and verify:
- (a) zero launch-week cards in `dashboard_hot_movers` after the next finalize;
- (b) the count of NULLed pairs matches b4;
- (c) no settled card's delta changed. Diff a before/after snapshot of the delta columns
  for cards with `set_release_date < current_date - 120`.

**Docs:**
- `docs/DATA_FLOWS.md` §1: a delta-gate bullet beside the freeze-recovery one.
- `docs/DATABASE.md`: the new functions.
- `docs/BACKEND.md`: `price_discovery.ts` row.
- `docs/OPERATIONS.md`: "a new set shows no delta chips for its first week — by design";
  the rolling-date symptom and its fix (one override row).
- CLAUDE.md "Catalog freeze recovery / delta guard" row gains the new migration
  filename only.

**Decision gates:**
1. **Delta gate scope.** Recommended: launch week, keyed on the OLD snapshot leg.
   Alternative: the whole discovery window. That removes ~7 weeks of every new set from
   Hot 24, and the data doesn't support it.

## PR 4 — Pause alerts in launch week

> Ask the operator: **(a) Agent-Teams or (b) direct?** before starting.

- [ ] Check whether #120 has merged. Pick the restate base accordingly (Composition).
- [ ] Migration `20261101000000`: `due_sold_threshold_alerts()` and
  `due_graded_sold_alerts()`, each restated verbatim plus the launch-week predicate. The
  RETURNS TABLE shapes are unchanged, so grants carry over. Re-assert `service_role`
  anyway.
- [ ] `PriceAlertsPanel.tsx` hint line in launch week.
- [ ] `alertsLaunchWeek.integration.test.ts` (B.5).
- [ ] If PR 4 merges before #120, message the #120 owner to rebase its restate.

**Docs:**
- `docs/DATA_FLOWS.md` (alerts) and `docs/DATABASE.md`.
- CLAUDE.md `alert-dispatcher` tree line: no change. The dispatcher's code is untouched;
  only the evaluators change.
- `COMPLETED_FEATURES.md`.

**Decision gates:**
1. **Graded alerts too?** Recommended: yes.
2. **Deferred firing on day 8 when still true?** Recommended: yes (pause, not drop).

## PR 5 — Observed comp drops launch-week sales; launch-week empties don't park dormant

> Ask the operator: **(a) Agent-Teams or (b) direct?** before starting.

- [ ] Run `/tmp/pd/b.sql` b2 and b5 to size the change. If b2 shows ~0 launch-week
  observed events, say so. The rule is still worth shipping, since #119 is growing
  observed volume, but its measured effect is nil today.
- [ ] Migration `20261102000000`: `market_observed_sold_summary_since(uuid,
  market_rss_card_type, timestamptz)`, invoker, EXECUTE revoked from
  public/anon/authenticated and granted to service_role.
- [ ] Worker card select + `PokemonCardCompSource.set_release_date`.
- [ ] `tryObservedSoldFallback()`: the B.2 rule; `raw.launch_week_included`.
- [ ] `processSoldFinish`: no streak increment for a launch-week empty.
- [ ] Jest unit tests (`observedSummaryCut`) + `observedLaunchWeek.integration.test.ts`.

**Land order:** migration **before** the Edge deploy. The worker calls the new RPC, so
deploy-then-migrate errors the observed leg (it falls through to PriceCharting, which is
not catastrophic, but it is noisy).

**Docs:**
- `docs/DATA_FLOWS.md` §2 (observed leg).
- `docs/BACKEND.md`.
- `.cursor/rules/ebay-sold-comps.mdc` (observed aggregation).
- `docs/DATABASE.md`.
- `COMPLETED_FEATURES.md`.

**Decision gates:**
1. **"Enough."** Recommended: the leg's existing bar (≥ 3 events or ≥ 1
   `user_confirmed`, latest ≤ 30 d) on post-launch events. Alternative: ≥ 5.
2. **Fallback when not enough.** Recommended: the full summary, launch included and
   flagged. Alternative: no observed comp (falls to PriceCharting/Browse).
3. **Dormancy rule scope.** Recommended: launch week. Alternative: the whole discovery
   window (more queue load).

## PR 6 — Corroboration launch week → `cant_tell`; outlier column, filter and bulk-RPC skip

> Ask the operator: **(a) Agent-Teams or (b) direct?** before starting. **Blocked until PR
> #120 is merged.**

- [ ] `soldCompSource.ts`:
  - [ ] `SoldCompBaselineCard.set_release_date`;
  - [ ] `soldCompCorroboration(..., now)`;
  - [ ] route `soldTrustFor` through it;
  - [ ] thread `set_release_date` to every `soldTrustFor` / `soldCompCorroboration`
    caller's `card` (`CardPricingPanel`, `CatalogGrid`, `collectionMetrics` via
    `usePortfolioValuation`, `gradingRoi`). Most callers already select the column.
- [ ] Fixture: the new optional fields + ≥ 6 cases; Jest copy test passes `as_of`.
- [ ] Migration `20261103000000`:
  - [ ] `sold_comp_corroboration_dated()`;
  - [ ] `admin_sold_comp_outliers` restated from #120's body: `corroboration` uses the
    wrapper; append `price_discovery_phase`;
  - [ ] `due_sold_threshold_alerts()` switches to the wrapper. Restate from the newest
    body, which includes PR 4's predicate if PR 4 has landed;
  - [ ] `mark_pricecharting_wrong_match_bulk()` skips launch week.
- [ ] `outlierReview.ts` / `SoldCompOutlierPanel.tsx`: "Hide launch week" (default on),
  phase chip, Wrong-match disabled on launch-week selection.
- [ ] Integration test against the fixture (SQL copy) + bulk-RPC skip test.

**Docs:** `docs/DATABASE.md` (outliers view column, wrapper), `docs/FRONTEND.md`
(soldCompSource, outlier panel), CLAUDE.md "Bulk outlier review" row (add the migration
filename), `COMPLETED_FEATURES.md`.

**Decision gates:**
1. **Scope.** Recommended: launch week only (38% vs 1–8%). Alternative: the whole
   discovery window (blinds the wrong-match signal on new cards).
2. **Wrong-match skip.** Recommended: skip launch-week pairs in the bulk RPC.
   Alternative: allow it, with a UI warning.

## PR 7 — Deal finder: hide launch week, label discovery

> Ask the operator: **(a) Agent-Teams or (b) direct?** before starting.

- [ ] Run `/tmp/pd/b.sql` b3 (`deals_in_launch_week`, `deals_in_discovery`). Report
  before/after.
- [ ] Migration `20261104000000`: `market_deal_finder` restated verbatim from
  `20261079000000` + the launch-week predicate + `set_release_date` appended at the end.
- [ ] `DealCard.tsx` chip; `DealsPage.tsx` + `alerts/DealsTab.tsx` copy.
- [ ] Extend `markSold.integration.test.ts`; `DealCard.test.tsx`; anon REST read still
  works.

**Docs:** `docs/DATA_FLOWS.md` §3, `docs/DATABASE.md`, CLAUDE.md "Deal finder" row
(filename only), `COMPLETED_FEATURES.md`.

**Decision gates:**
1. **Hide/label scope.** Recommended: hide presale + launch week, label days 8–59 (44
   sealed). Alternatives: hide the whole window; label only.

## PR 8 — Digest and guard-stats baselines exclude launch week

> Ask the operator: **(a) Agent-Teams or (b) direct?** before starting.

- [x] Confirm #119's status. Restate `run_data_health_digest()` from the newest body on
  main. (#119 landed; restated from `20261091000000`.)
- [x] Migration `20261105000000` (**built as `20261107000000`**, see the decisions log):
  - [x] `outlier_count` excludes launch-week rows (NULL-safe: undated cards stay in);
  - [x] new metrics `outliers_launch_week` and `guard_rejections_24h_launch_week`;
  - [x] `admin_guard_rejection_stats` gets an appended `launch_week` column (check the
    view's latest definition first). (No such view: appended `launch_week_24h/_7d/_30d`
    to `admin_sold_guard_rejection_summary` and `launch_week_count` to
    `admin_sold_guard_rejection_daily`; breakdown unchanged.)
  - [x] `qty_delta_stalled` detail `* 6` → `* 12` (decisions log 2026-12-02).
- [x] Admin guard-stats panel: a "launch week" split (`guardRejectionNotes.ts` if
  relevant).
- [x] Digest integration test (B.7). (`__tests__/integration/digestLaunchWeek.integration.test.ts`.)

**Docs:** `docs/OPERATIONS.md` (digest metric list), `docs/DATABASE.md`,
`COMPLETED_FEATURES.md`.

**Decision gates:**
1. **Exclude or split.** Recommended: exclude launch week from the WARN's count and
   report it as its own metric. Never drop it silently.

---

## Operator decisions log

Record every decision-gate answer here, dated, so parallel agents don't re-ask. The
(a)/(b) execution-mode question is **never** recorded here: ask it fresh for every PR.

- **2026-12-01 (design, operator-directed via the lead):**
  - The principle at the top of this file.
  - Windows: singles 60 d, sealed 45 d, launch week days 0–7, presale in-window,
    provisional until the ME06 re-measure (~2027-01-05).
  - Display A.1–A.5.
  - Protection B.1–B.7.
  - No value predictions.
- **2026-12-01 (operator, Step 0 — "good with all recommendations"):** all 11 open
  questions answered with the recommendation:
  1. Protections key on launch week (presale + days 0–7); labels key on the discovery
     window. 2. Corroboration `cant_tell` in launch week only. 3. Deal finder hides
     presale + launch week, labels days 8–59 (sealed 8–44). 4. Free/anon see the one-line
     movement figure; the chart stays paid. 5. Graded alerts pause in launch week too.
     6. Launch-week empties do not count toward 365-day dormancy. 7. JSON-LD omits
     `offers` in presale + launch week. 8. The bulk wrong-match RPC refuses launch-week
     pairs. 9. Portfolio launch markers only for a held set ≥ 5% of the total. 10. Rolling
     release dates: rely on `suspicious_release_dates` + one-row overrides, no new code;
     b1 must be clean before PR 3 lands. 11. Re-measure on 2027-01-05 (ME06 day 60; a
     scheduled reminder was set up); adjust all three constant copies in one PR if the
     ±10% day moves > 7 days.
  - PR 1 decision gates (same answer): 1.1 `Price discovery · day N` / `Presale`, neutral
    styling, A.2 tooltips. 1.2 Last sale is the headline only when a dated sale is ≤ 14
    days old. 1.3 Narrow tiles show `Day N` with the full label in title/aria. 1.4 = Q7.
  - The spec branch is pushed and opened as a docs PR.
- **2026-12-02 (operator, PR 3 / PR 5 gates):** 3.1 = launch week keyed on the OLD
  snapshot leg (= Step 0 recommendation). PR 5 gates confirmed "yes" to all three
  recommendations: 5.1 "enough" = the leg's existing bar (≥ 3 events or ≥ 1
  `user_confirmed`, latest ≤ 30 d) on post-launch-week events; 5.2 fallback = the full
  summary, launch week included and flagged (`raw.launch_week_included`); 5.3 dormancy
  rule scope = launch week (= Q6). Order approved: PR 3 → PR 5 → 4 → 6 → 7 → 8.
- **2026-12-02 (sold-source lead, agreed):** PR 8's `run_data_health_digest()` restate
  also fixes the `qty_delta_stalled` detail tick count (`* 6` → `* 12`, "~18" → "~36"
  poll ticks; qty poll 12×/day since #119). A deliberate non-additive line — flag it in
  PR 8's body.
- **2026-12-03 (operator, "go with recommendations"):** PR 4 gates 4.1 graded alerts pause
  too (= Q5) and 4.2 paused not dropped (deferred firing on day 8). The PR 5 deviation
  — `launch_week_included` not persisted (market_sold_comps has no jsonb) — is resolved
  by adding a nullable column in PR 6. Migration numbering: reservations at or below
  `20261102000000` are unusable once 20261102 is applied (out-of-order push); each
  remaining PR takes the next free number above the newest applied migration (PR 4 =
  `20261103000000`).
- **2026-12-03 (PR 3 landed):** post-landing check (c) found 44 cards in the
  release < today − 120 cohort changed — all ME05: Pitch Black, exactly b4's prediction
  (stale launch-week deltas on cards whose price had not moved since launch week).
  Expected behaviour; the check's premise was too strong.
- **2026-12-04 (operator, PR 8 gate 8.1 approved):** exclude launch week (presale +
  days 0–7) from `outlier_count`, so it cannot trip `outlier_growth`, and report it
  separately (`outliers_launch_week`; guard rejections get
  `guard_rejections_24h_launch_week`). Never dropped silently. Built choices:
  `outliers_acknowledged` stays all-phase; guard-rejection phase is taken on the
  rejection's UTC date, outlier phase on today's (the view's column).
  Migration renumbered `20261105000000` → `20261107000000`: `20261105000000` is used by
  PR 7, `20261106000000` is reserved by `deal-listing-identity`. View-name correction:
  `admin_guard_rejection_stats` does not exist; `20260921000000` created three views
  (`admin_sold_guard_rejection_summary` / `_breakdown` / `_daily`). PR 8 appends columns
  to summary and daily; breakdown is untouched. Day-8 rebase (code-review finding,
  operator-approved): outliers that were launch week at the previous digest's run date
  and are not today are added to yesterday's `outlier_count` before the `outlier_growth`
  check (metric `outliers_left_launch_week`), so their return on day 8 is not read as growth.

---

## Open questions for the operator (each with a recommendation)

1. **Protections keyed on launch week, labels on the discovery window.** Is that split
   right? *Recommended: yes* (38% vs 1–8% corroboration; post-day-7 disagreement is
   wrong-match signal).
2. **Corroboration scope (B.3).** *Recommended: launch week only.*
3. **Deal finder (B.6).** *Recommended: hide presale + launch week, label the rest of the
   window.*
4. **Free/anon movement line (A.3).** *Recommended: show the one-line figure; the chart
   stays paid.*
5. **Graded alerts pause (B.5).** *Recommended: yes, for consistency, at ~zero cost.*
6. **Dormancy (B.2).** Should launch-week empties count toward the 365-day dormant
   parking? *Recommended: no.*
7. **Public JSON-LD (A.1).** *Recommended: omit `offers` during presale + launch week.*
8. **Outlier wrong-match during launch week (B.3).** *Recommended: the bulk RPC refuses
   it.*
9. **Portfolio marker threshold (A.5).** *Recommended: held set ≥ 5% of total.*
10. **Rolling release dates (B.4 risk).** *Recommended: rely on `suspicious_release_dates`
    + one-row overrides, and require `/tmp/pd/b.sql` b1 to be clean before PR 3 lands.
    No new code.*
11. **Re-measure trigger.** *Recommended: a scheduled check on 2027-01-05 (ME06 day 60);
    adjust the constants in all three copies in one PR if the ±10% day moves > 7 days.*

---

## Not in scope

- **No value predictions.** No settled-price estimate, decay projection, or "fair value".
- **No change to PriceCharting's aggregate.** It is a single undated `loose-price`. It
  cannot be filtered by date, and this plan does not try.
- **No new vendor** or new sold source.
- **No change to stored data**: no snapshot filtering, deletion or new prune jobs. The
  `catalog_group_freeze_recovery` no-prune rule stands.
- **No change to the 14-day `CATALOG_RELEASE_WINDOW_DAYS`** plausibility relaxation.
- **No change to portfolio values** or the `portfolio-snapshot` Edge blend.
- **Not the group-24461 class** (new products added to an old group). Their group release
  date is old, so they read as settled. This is the same accepted limit as the freeze
  work.
- The change-only-snapshot meaning of "24h delta" (flagged 2026-09-22, still open) is
  not addressed here.

---

## Appendix — files and lines verified against `origin/main` (0589163)

`tcgPriceBasis.ts:83-87,105-113,120-124,145-158` ·
`collection/collectionMetrics.ts:22,326,371,413-417,431-434,605,741,798,1122-1124,1145` ·
`collection/ValueConfidenceBanner.tsx:5,126,165` · `CardPricingPanel.tsx:45-58,251-259,268-337,339` ·
`CatalogGrid.tsx:372-377,671-676` · `HomePage.tsx:196,327,362,378` · `SetsDirectoryPage.tsx:387,496` ·
`LatestSetCarousel.tsx:97-104` · `CardDetailPage.tsx:297,351-372,862-897,1260,1271` ·
`ResearchTabs.tsx:28` · `public-pages/src/pages/card/[id]/[slug].astro:40,89,105-125` ·
`_shared/listing/tcgcsv_product.ts:302,347,367` · `_shared/listing/market_comps.ts:177` ·
`_shared/listing/market_sold_comps_ingest_card.ts:141-142,155-260,609,745-768,1004-1030,1135-1166` ·
`market-sold-comps-queue-worker/index.ts:209-217` ·
`20261008000000_user_confirmed_sold.sql:52-72` · `20261070000000…:96-222` ·
`20260711000000_hot_mover_alerts.sql:49-76,87-247` · `20260725000000_graded_alerts.sql:74` ·
`20261074000000…:87` · `20261079000000` (deal finder latest) · `20261080000000…:238,308` ·
`20261085000000…:243-250,712-716` · `20261024000000` (override trigger) ·
`20260909000000` (newest-set dormancy) · `20260923000000…:34` (value-at-add captured_at).
PR #120 references are to branch `sold-source-p1-corroboration` (`9173852`); PR #119 to
`sold-source-p2-observed-growth`.
