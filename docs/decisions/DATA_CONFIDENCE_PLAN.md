# Data Confidence Plan — Phase 2

> **Status (2026-07-13): all six items shipped — this is now a decision
> record, not a work plan.** Cited by migrations `20260628140000`,
> `20260702121000`, `20260702180000`; kept for that paper trail. The only
> live content is the **Reconciliation note at the bottom** (Phase 3 candidates — source mix,
> ratio-band tuning, PPT calibration watch). Everything else is history;
> `CLAUDE.md` carries the living description of what was built.

> **Item 5 is CLOSED, not pending (2026-07-29).** Its subject — the
> disappearance-confidence formula and the `observed_confidence_calibration`
> views it was to be recalibrated against — was deleted by
> `20260928000000` after a getItem sample found 149 of 150 disappearance
> "sales" still live on eBay, with a survivor control returning the identical
> 149/150. There was no signal to calibrate. Anything below about
> disappearance inference describes a subsystem that no longer exists; see
> `DISAPPEARANCE_DETECTION_REMOVAL.md`.

Follow-on to `FIXES.md` (Fixes 1–5, shipped 2026-06-28). That round delivered
**observability** — you can now *see* freshness, sources, dead letters, budgets,
and anomalies in the admin panel. This round targets the **accuracy and
integrity of the numbers themselves**, which observability does not address.

Ordered by effort, **lowest first**. Each item is self-contained; do them in
any order, but the sequence below minimizes context-switching. Read `CLAUDE.md`
for system context before implementing.

> ⚠️ **Urgency note:** Item 3 (graded dedup) was a *live data-corruption bug*.
> ✅ **Fixed & migrated 2026-06-28** — see item 3 below.

---

## 1. Robust observed averaging — median + dispersion (~30 min) ✅ DONE (2026-06-28)

**Status: shipped.** Migration `20260628150000_observed_summary_robust.sql`
recreates `market_observed_sold_summary` with:
- `average_price_cents` now = median (`percentile_cont(0.5)`) instead of `avg`.
  Column name kept, so no worker/UI churn.
- New `price_spread_cents` (IQR = P75 − P25), appended last (`CREATE OR REPLACE
  VIEW` only allows adding columns at the end).
- `CLAUDE.md` updated (sold-source fallback chain note).

**Effort: lowest.** Single SQL view recreate. No app or worker changes.

**Problem:** `market_observed_sold_summary` reports `round(avg(price_cents))`
(migration `20260628120000`). The mean is outlier-sensitive — one mis-parsed
title (a 4-card lot, a sealed box, a graded slab past the regex) at $999 drags
the whole "observed" comp. Your disappearance imputation already trusts the
median internally (`percentile_cont(0.5)` at `observed_sales.sql:202`); the
summary should too.

**Change:** New migration `<ts>_observed_summary_robust.sql` that recreates
`market_observed_sold_summary` with:
- Headline price = `percentile_cont(0.5) within group (order by price_cents)`
  (median) instead of `avg`. Keep `average_price_cents` as the column name to
  avoid worker/UI churn, or add `median_price_cents` alongside and switch the
  worker read.
- Add a dispersion column: `stddev_samp(price_cents)` or IQR
  (`percentile_cont(0.75) - percentile_cont(0.25)`), exposed as
  `price_spread_cents`.
- (Optional) compute coefficient of variation downstream so a wide spread
  lowers displayed confidence even when `sample_size` is large.

**Worker touch (only if column renamed):**
`market_sold_comps_ingest_card.ts` `tryObservedSoldFallback()` select list
(~line 86).

**Acceptance:** A card with one extreme outlier no longer shows a skewed
observed comp; the summary exposes a spread the UI can read.

---

## 2. Cross-source sanity bounds (~1 hr) ✅ DONE (2026-06-28)

**Status: shipped.** Migration `20260628160000_sold_comp_outliers.sql` creates
`admin_sold_comp_outliers` (ratio filter `[0.25, 4.0]`, ordered by worst ratio,
`grant select to authenticated`). `AdminPage.tsx` "Sold Comp Outliers" panel
added — count badge, card-linked table, warn styling. `CLAUDE.md` updated.

**Effort: low.** One SQL view + one admin panel cloned from an existing one.

**Problem:** Every source (observed, PPT, Finding) writes `market_sold_comps`
with no plausibility check against the one price you always have — TCGplayer
market. A sold comp of $2 against an $80 TCGplayer price (or the reverse) is
almost certainly a parse error or wrong-card match, and nothing flags it.

**Change:**
- Migration `<ts>_sold_comp_outliers.sql`: view `admin_sold_comp_outliers`
  joining `market_sold_comps` to `pokemon_card_images`, computing
  `ratio = average_price_cents / nullif(tcgplayer_price_cents, 0)` and
  selecting rows where `ratio` is outside `[0.25, 4.0]` (tune later). Include
  `source`, `sample_size`, both prices, and `updated_at`. `grant select to
  authenticated`.
- `AdminPage.tsx`: add a "Sold Comp Outliers" section — copy the
  `catalog_ingest_anomalies` panel pattern (query + table + warn styling). This
  is the data-quality analog of the catalog anomaly panel you already have.

**Acceptance:** Implausible comps surface in the admin panel instead of
silently feeding the grid.

---

## 3. Graded comp dedup — fix double-counting (~1.5 hr) ✅ DONE (2026-06-28)

**Status: shipped & migrated.** Parser plumbing + table column + unique index +
upsert + cleanup migration all landed. Changes:
- `finding_sold_parse.ts` — `GradedSoldItem.ebay_item_id` + `itemId()` extractor.
- Migration `20260628140000_graded_comps_dedup.sql` — adds `ebay_item_id`,
  collapses existing dupes (keeps earliest `ctid` per logical sale), partial
  unique index `uq_graded_card_sold_comps_item`.
- `market_sold_comps_ingest_card.ts` — `.insert()` → `.upsert(..., { onConflict:
  "ebay_item_id", ignoreDuplicates: true })`.
- Tests added in `findingSoldParse.test.ts` (parsed id + null-id cases).
- `CLAUDE.md` updated.

**Effort: medium.** Parser plumbing + table column + unique index + upsert +
one cleanup migration.

**Problem:** `processSoldFinish()` does a blind `.insert()` of graded items on
every run (`market_sold_comps_ingest_card.ts:310`), and
`graded_card_sold_comps` has **no unique constraint** (`20260625060000`). Each
time the Finding API returns the same graded sale, it is inserted again — a
card refreshed 10× accumulates 10 copies of the same sale. You already solved
this correctly for `market_observed_sales` via
`uq_market_observed_sales_disappearance` on `ebay_item_id`; graded comps needs
the same.

**Change:**
1. **Parser:** `finding_sold_parse.ts` — capture `itemId` from the raw Finding
   item (it is in the response body, just not extracted today) and add
   `ebay_item_id: string | null` to `GradedSoldItem` (~line 16, ~line 111).
2. **Migration** `<ts>_graded_comps_dedup.sql`:
   - `alter table graded_card_sold_comps add column ebay_item_id text;`
   - De-dupe existing rows (keep one per logical sale — e.g. `min(id)` grouped
     by `pokemon_card_image_id, card_type, grading_company, grade, price_cents,
     sold_at`) **before** adding the constraint.
   - `create unique index uq_graded_card_sold_comps_item on
     graded_card_sold_comps (ebay_item_id) where ebay_item_id is not null;`
3. **Worker:** `market_sold_comps_ingest_card.ts:310` — change `.insert()` to
   `.upsert(..., { onConflict: "ebay_item_id", ignoreDuplicates: true })`,
   mapping the new `ebay_item_id`.
4. **Tests:** `finding_sold_parse` is Jest-tested — add a case asserting
   `ebay_item_id` is parsed.

**Acceptance:** Re-running a refresh on the same card inserts zero new graded
rows; existing duplicates are collapsed.

---

## 4. Grid-level confidence surfacing (~1.5–2 hr) ✅ DONE (2026-07-12, exceeded scope)

**Status: shipped, well beyond the sketch below.** The modest "sample-size
superscript" became the composite trust system: `soldTrustAssessment()` /
`SoldTrustMeter.tsx` (2026-07-12) renders a 3-bar high/medium/low meter next to
every sold value on the Hot 24 tiles, all three grid views, and the detail
page's Market Overview, with a click-to-open receipt popover itemizing source,
confidence, sample size, staleness, and the TCG plausibility baseline. Grid
tooltips use the full `soldSourceTooltip()`; thin-sample chips share
`THIN_SAMPLE_MIN`. See the `soldCompSource.ts` / `SoldTrustMeter.tsx` rows in
`CLAUDE.md`.

**Effort: medium.** Frontend only — grid query + render in `PokemonDashboard`.

**Problem:** Source/confidence is shown on the card *detail* page but not on the
catalog grid operators actually scan. A `$45` from 3 disappearances looks
identical to `$45` from 40 confirmed sales (`PokemonDashboard.tsx`).

**Change:**
- `pokemonDashboardGridFetch.ts`: include `source`, `sample_size`, and
  `source_confidence` in the grid select (they exist on
  `market_sold_comps` / the activity view).
- `PokemonDashboard.tsx`: render a compact signal next to the sold price — a
  sample-size superscript (`$45·n12`) and/or a muted dot for
  legacy/low-confidence rows. Reuse `soldSourceMeta()` from `soldCompSource.ts`
  so grid and detail stay consistent.

**Acceptance:** An operator can distinguish thin/low-confidence comps from
deep/confirmed ones without opening the detail page.

---

## 5. Disappearance confidence calibration (~2–3 hr)

**Effort: medium-high.** Read-only analysis view + backtest query; optional
admin panel. Highest *strategic* value — validates the moat.

**Problem:** The disappearance confidence (`0.5 + bonuses, capped 0.9`,
`observed_sales.sql:255`) is an unvalidated heuristic, yet it decides whether a
comp reads "Observed" vs "Observed (est)". You have ground truth available:
`qty_delta` events (confidence 1.0, real sales).

**Change:**
- Migration `<ts>_disappearance_calibration.sql`: view
  `observed_confidence_calibration` that, per card+finish, joins
  disappearance-inferred prices to later `qty_delta`-confirmed prices in the
  same window and computes the error (`abs(inferred - confirmed) / confirmed`),
  bucketed by the disappearance's assigned confidence band.
- Run it to see the actual error distribution per band. Use the result to
  **recalibrate** the `0.5–0.9` formula from data, or adjust the
  `confidence >= 0.60` cutoff in `market_observed_sold_summary`.
- (Optional) surface a one-line summary in `AdminPage.tsx`
  ("inferred prices within ±X% of confirmed, n=Y").

**Acceptance:** You can state, with a number, how accurate inferred comps are —
turning "I labeled it inferred" into "inferred is within ±12% 80% of the time."

**Risk:** Needs enough overlap between the two methods on the same cards to be
meaningful. If overlap is thin, this becomes a standing view that gets more
useful as `qty_delta` data accumulates — still worth landing now.

**Implementation note (2026-07-02, shipped):** landed in `20260702180000` as
`observed_confidence_calibration` (pair rows) + `_summary` (per-band
n/median/p80/mean), both operator-gated. First read against dev (23 pairs —
thin, as the risk note predicted, but directionally strong and monotonic):

| band | n | median | 80th pct |
|------|---|--------|----------|
| 0.80–0.90 | 11 | ±6% | ±52% |
| 0.70–0.79 | 7 | ±21% | ±50% |
| 0.60–0.69 | 5 | ±382% | ±1087% |

The acceptance number: **top-band inferred prices are within ±6% of confirmed
(median), n=11.** The 0.60–0.69 band looks like garbage, which argues for
raising the summary cutoff to 0.70 — but that costs 29% of observed coverage
(253 → 179 servable card+finishes) on n=5 evidence, and
`market_observed_sold_summary` already medians across ≥3 events, which damps
single bad prices. Deliberately deferred: recalibrate the 0.50–0.90 formula
and/or the 0.60 cutoff when the bands hold at n ≥ 30 pairs, citing these
views in the migration comment. The per-band line renders in AdminPage's
Observed Sales Coverage panel.

**Second read (2026-07-13, n=57 total — bands at 24/19/14, nearing the n ≥ 30
trigger):** the picture degraded as n grew, and not in the way the first read
predicted:

| band | n | median | 80th pct | vs first read |
|------|---|--------|----------|---------------|
| 0.80–0.90 | 24 | ±15% | ±57% | was ±6% (n=11) |
| 0.70–0.79 | 19 | ±50% | ±84% | was ±21% (n=7) |
| 0.60–0.69 | 14 | ±105% | ±288% | was ±382% (n=5) |

The first read framed the decision as "0.60–0.69 is garbage, 0.70+ is fine."
The second read says **0.70–0.79 is also poor** (median error half the price),
so the cutoff question is no longer just about the bottom band. Fresh coverage
cost at each cutoff (30-day events, ≥ 3 per card+finish, measured 2026-07-13):
0.60 → 241 servable card+finishes, 0.70 → 183 (−24%), 0.80 → 44 (−82%).
Raising the summary cutoff to 0.80 is therefore off the table — it would
gut observed coverage precisely when the source-mix problem (see
reconciliation note below) needs observed to grow. The live options when
bands hold at n ≥ 30:
1. Cutoff → 0.70 (kills the worst band, −24% coverage), AND
2. demote 0.70–0.79 from "medium" to "low" in `soldTrustAssessment()`'s
   tier thresholds (display-side honesty, zero coverage cost) — its current
   ≥ 0.7 = medium threshold was set citing the first read's ±21%, which no
   longer holds.

---

## 6. Daily integrity digest / push alerting (~2–3 hr+) ✅ DONE (2026-07-02, since extended)

**Status: shipped.** Migration `20260702121000_data_health_digest.sql` —
`run_data_health_digest()` (pg_cron daily 13:00 UTC) writes `data_health_digest`
and pushes to the `data_health_webhook_url` Vault secret when issues exist
(the "delivery decision" landed as webhook). Since extended far past this
item's scope: zero-write sentinels, cron HTTP failure/timeout checks,
table-size trends, review-aware outlier counts, graded-ingest metrics — see the
`data_health_digest` row in `CLAUDE.md` for the full check inventory.

**Effort: highest.** Summary table + pg_cron job + delivery mechanism (the
wildcard).

**Problem:** The admin panel is pull-only — it only helps when you open it. The
conditions that matter for confidence (`qty_delta_30d == 0`, `processed == 0`
over 24 h, climbing stale ratio, dead-letter spikes, new outliers from item 2)
should *push*.

**Change:**
- A pg_cron job (per the pg_cron-only invariant — no GitHub Actions) that
  evaluates the health views daily and writes a `data_health_digest` row, and/or
  sends a notification.
- **Delivery decision needed** (drives effort): in-app digest row only (cheap),
  email via an edge function, or a webhook/Slack ping. Pick the lightest path
  that you'll actually see.

**Acceptance:** You learn the moat stopped accumulating the day it happens, not
weeks later.

---

## Effort summary

| # | Item | Effort | Type | Notes |
|---|------|--------|------|-------|
| 1 | Robust observed averaging (median + spread) | ~30 min | SQL view | ✅ done 2026-06-28 |
| 2 | Cross-source sanity bounds | ~1 hr | SQL view + panel | ✅ done 2026-06-28 |
| 3 | Graded comp dedup | ~1.5 hr | Parser + migration + worker | ✅ done 2026-06-28 |
| 4 | Grid-level confidence surfacing | ~1.5–2 hr | Frontend | ✅ done 2026-07-12 (SoldTrustMeter) |
| 5 | Disappearance calibration | ~2–3 hr | Analysis view | ✅ done 2026-07-02; recalibration decision pending n ≥ 30 |
| 6 | Daily integrity digest / alerting | ~2–3 hr+ | pg_cron + delivery | ✅ done 2026-07-02 (webhook push) |

**Recommended sequence:** all six items shipped as of 2026-07-12.

---

## Reconciliation note (2026-07-13) — what this plan did NOT cover

All six items are done, but a same-day audit of live calibration/digest data
found the plan's framing has a blind spot: every item targets the accuracy of
*individual* sources, and none addresses the **source mix**. As of 2026-07-13,
of ~2,960 sold comps: **56% are `browse_estimate`** (asking-price medians — the
weakest signal, added post-plan as a Finding-API-decommission fallback), 34%
PPT, and only **10% observed** — the moat source this plan was built to
validate. The trust meter (item 4) correctly labels the weak majority, but
labeling isn't fixing the mix.

Candidate Phase 3 items, by leverage:

1. **Shift mix toward observed** — already in motion (qty-poll floor $5 → $3 in
   `20260727000000`, `browse_getitem_budget` only ~20% utilized pre-widen);
   measure via the digest's `sold_source_counts` trend.
2. **Act on the item-5 second read** when bands hold at n ≥ 30 (see options in
   item 5 above — cutoff 0.70 + trust-meter demotion of 0.70–0.79).
3. **Tune the [0.25, 4.0] ratio band** — item 2 said "tune later"; it never
   happened, and the 2026-07-13 outlier review found a whole class (sub-$1
   bulk cards) parked at 4.02–4.97x. Structural fix shipped (`20260727000000`
   price floors), but `sold_comp_guard_rejections` now exists as labeled
   ground truth for a data-driven band revision.
4. **Watch PPT calibration** (`ppt_sold_calibration_summary`, shipped
   `20260722000000` under the PPT backfill plan): first read 2026-07-13 is
   n=6, median ±131% — too thin to act on, ugly enough to re-check monthly.

## Cross-cutting reminders

- Every migration: `grant select ... to authenticated` for any view the admin
  panel reads (auth-gated page).
- Keep `CLAUDE.md` current per the maintenance invariant — items 2, 3, 5, 6 add
  tables/views/cron and must be reflected there in the same change.
- `market-sold-comps-queue-worker` remains the sole writer to
  `market_sold_comps` / `graded_card_sold_comps` (single-writer invariant) —
  item 3's upsert change stays inside that path.
