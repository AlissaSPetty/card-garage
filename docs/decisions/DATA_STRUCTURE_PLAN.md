# Data Structure Plan — Phase 3

**Date:** 2026-07-02
**Status: all 7 items shipped — this is a decision record, not a work plan
(restated 2026-07-25; the header read "Proposed" long after the work landed).**
Verified in place: item 1 → `sold_comp_ratio_ok()` + the flagged read model;
item 2 → `.github/workflows/schema-drift.yml`; item 3 → the structural checks in
`run_data_health_digest()`; item 4 → the retention policy now maintained in
`docs/DATABASE.md`; item 5 → `card_price_history`; item 6 →
`20260702160000_tcgcsv_contract_parity_digest.sql`; item 7 → carried into
`DATA_CONFIDENCE_PLAN.md`. `CLAUDE.md` + `docs/DATABASE.md` carry the living
description of what was built; this file is kept for the paper trail its
migrations cite.
**Follows:** `SOLD_COMPS_RELIABILITY_PLAN.md` (Phases 0–4, shipped) and
`DATA_CONFIDENCE_PLAN.md` (items 1–3 shipped; 4–6 open — item 6 lands with
migration `20260702121000_data_health_digest.sql` in this change set).

**Goal:** A data *structure* solid enough to freeze — so the display phase
builds on one stable contract and never has to reach back into pipeline
internals. Prior rounds fixed ingestion (Phase 0–4) and accuracy/visibility
(Confidence 1–3, 6). This round fixes the remaining structural risks: bad
values that are *detected but still served*, history split across two
incompatible shapes, unbounded growth with no policy, schema drift with no
tripwire, and silent contract drift from the one upstream with no SLA.

Ordered by dependency, then effort. Read `CLAUDE.md` first. Every item that
adds tables/views/cron must update `CLAUDE.md` in the same change
(invariant #7) and gate any new ops surface with `public.is_operator()`
(invariant #8, added in `20260702120000`).

---

## 1. Outlier servability guard (~1–1.5 hr) — detected ≠ withheld

**Problem:** `admin_sold_comp_outliers` (migration `20260628160000`) flags
sold comps outside 25%–400% of TCGplayer market price — but only in the admin
panel. The identical value still renders, unmarked, on the grid and card
detail page until the operator happens to look. For a product whose upgrade
pitch is trust, a comp known to be implausible must never be served as if it
were clean.

**Design constraint:** the single-writer invariant (invariant #1) says only
`market-sold-comps-queue-worker` writes `market_sold_comps`. Do **not** add a
cron job that writes a flag column onto that table — put the flag in the
**read model** instead, computed from the same ratio expression. Zero new
writers, zero staleness (the flag is always current with both prices), zero
migration risk to the sold path.

**Change:**
- Migration: recreate `pokemon_card_images_with_market_activity` adding
  `sold_comp_flagged boolean` per finish-bearing sold column — true when the
  comp/TCGplayer ratio falls outside `[0.25, 4.0]` (extract the bounds into
  an immutable SQL function `sold_comp_ratio_ok(avg_cents, tcg_cents)` so the
  view and `admin_sold_comp_outliers` share one definition — today the bounds
  are duplicated literals).
- `CardDetailPage.tsx` + `PokemonDashboard.tsx`: when flagged, dim the value
  and add a tooltip ("outside plausible range vs TCGplayer — under review").
  Dim, don't hide: hiding data silently is its own trust problem; labeling it
  is honest.
- `soldCompSource.ts`: extend `soldSourceMeta()` so the badge system carries
  the flagged state — keeps grid/detail rendering consistent (same reuse
  argument as Confidence item 4).

**Acceptance:** a comp appearing in `admin_sold_comp_outliers` renders dimmed
with an explanation everywhere it appears, with no new writer to
`market_sold_comps`.

---

## 2. Schema-drift tripwire in CI (~1 hr) — never re-live 2026-06-10

**Problem:** the 2026-06-10 investigation found prod columns
(`min_price_cents`, `max_price_cents`, `most_recent_sold_*`) existing in no
migration and no code — schema drift that took a full audit to discover.
Nothing prevents recurrence; hotfix SQL applied via the dashboard or psql
silently diverges from `supabase/migrations/`.

**Change:** GitHub Actions step (build/test CI is allowed — the pg_cron-only
invariant #3 bans *scheduling*, not CI checks) that runs
`supabase db diff --linked --schema public,private` and fails the workflow on
any non-empty diff. Document the escape hatch in the workflow comment: if the
diff is intentional, the fix is `supabase db diff -f <name>` to capture it as
a migration, never to skip the check.

**Acceptance:** a column added via the dashboard turns the next PR red with
the exact missing DDL in the log.

---

## 3. Structural integrity checks in the digest (~45 min)

**Problem:** FKs with `on delete cascade` protect against orphaned *rows*,
but not orphaned *meaning*. Two known gaps:
- **Finish drift:** `market_sold_comps` rows keyed by `(card_id, card_type)`
  where that finish is no longer in `tcgplayer_active_finishes()` — the
  catalog moved on, the comp remains and can still be joined/served. The
  finish tri-sync invariant (#4) protects code paths, not stored rows.
- **Snapshot continuity:** a card whose `tcgplayer_price_snapshots` series
  has a gap larger than the ingest cadence implies missed change-only writes
  or a silently failing group — per-card, invisible to run-level logging.

**Change:** extend `run_data_health_digest()` (migration `20260702121000`)
with two metrics + WARN issues:
- `finish_drift_count`: comps whose `card_type` isn't returned by
  `tcgplayer_active_finishes()` for that card; WARN when > 0 (list top 10 ids
  in `metrics` for triage).
- `snapshot_gap_cards`: cards with a snapshot older than 8 days whose current
  `tcgplayer_price_cents` differs from the last snapshot value (change
  happened, snapshot didn't); WARN when > 25.

**Acceptance:** both numbers appear in `data_health_digest.metrics` daily;
seeding a synthetic drifted row triggers the WARN in the next run.

**Triage outcome (2026-07-02 first run, remediated in `20260702150000`):**
- `finish_drift_count = 1466` was real: 1464 empty Finding-era placeholder
  rows stranded by later finish-set changes (the sync trigger only fires on
  FIRST tcgplayer data arrival) plus a live leak — sweep Part A and the
  dead-letter requeue enqueued observed finishes without checking they were
  still active. Fixed with `market_sold_finish_servable()` guards on all
  background enqueue paths, a daily pruner (`market_sold_prune_drifted_comps`,
  12:30 UTC), and a one-off backlog flush. The WARN now fires on
  `finish_drift_stale` (rows older than the pruner tolerance) instead of > 0,
  since fresh drift inside the tolerance window is expected churn.
- `snapshot_gap_cards = 641` was entirely false positives: card-level
  `tcgplayer_price_cents` falls back market → lowWithShipping → low →
  directLow, while snapshots change-detect on `market_price_cents` only, so
  fallback-priced cards can never match. The check now compares per-finish
  JSON `market_cents` against the latest snapshot per `(card, sub_type_name)`
  (> 2-day persistence, WARN > 0) — verified 0 mismatches catalog-wide.

---

## 4. Retention + growth policy, written down (~1 hr)

**Problem:** retention is currently a mix of explicit and accidental.
Explicit: `tcgplayer_price_snapshots` pruned to 1 row/card/day after 48 h;
observation logs pruned at 30/90 days; run logs at 30 days. Accidental:
`market_sold_comp_snapshots`, `market_observed_sales`, and
`graded_card_sold_comps` grow forever with no policy — which is *correct*
(they're the historical product and the moat) but undecided, and undecided
becomes a 3 a.m. problem at scale.

**Change:**
- Decide and document (in `CLAUDE.md`'s table section): sold snapshots,
  observed sales, and graded comps are **permanent by policy** — they are the
  product. Never add a prune without a plan doc.
- Add `pg_total_relation_size()` for the five largest market tables to the
  digest `metrics` (trend visibility long before it's a problem).
- Write the trigger condition now, act later: when any permanent table passes
  ~10 M rows or ~5 GB, revisit with monthly partitioning on the time column
  (`sold_at` / `observed_at` / `ingested_at`). At current volumes this is
  years out; the point is the decision is pre-made.

**Acceptance:** table sizes visible in the daily digest; `CLAUDE.md` states
the retention policy per table so no future agent "helpfully" prunes the moat.

---

## 5. Unified price-history read model (~1.5–2 hr) — the bridge to display

**Problem:** history lives in two shapes: `tcgplayer_price_snapshots`
(per-finish market price, change-only) and `market_sold_comp_snapshots`
(per-finish sold aggregate + source), plus `graded_card_sold_comps`
(event-level graded sales). `PriceHistoryChart.tsx` reads only the first.
POST-02 (price history charts) will otherwise force the display layer to
learn three schemas — the exact coupling this phase exists to prevent.

**Change:** one view, one contract:

```sql
create view public.card_price_history as
  -- (card_id, card_type, series, price_cents, observed_at,
  --  sample_size, source, confidence)
  select ..., 'tcgplayer' as series, null::int as sample_size, ...
    from public.tcgplayer_price_snapshots
  union all
  select ..., 'ebay_sold' as series, sample_size, source, source_confidence
    from public.market_sold_comp_snapshots
  union all
  select ..., 'graded_sold' as series, 1, source, null
    from public.graded_card_sold_comps;
```

Grant to `authenticated` (product data, not ops — no operator gate). Index
check: both snapshot tables already index `(card, ingested_at/created_at)`;
verify the union's per-card fetch plans before shipping. Then `PriceHistoryChart`
consumes only this view — sold overlay and graded scatter become series
toggles, not new data plumbing. **This is the contract the data layer freezes
on:** the display phase may add series toggles, never new table reads.

**Acceptance:** card detail chart renders TCGplayer + sold history from one
query; no frontend file imports snapshot-table names directly.

**Implementation note (2026-07-02, shipped):** `card_price_history` landed in
`20260702170000` (security_invoker, authenticated grant). Two findings during
implementation:
- `market_sold_comp_snapshots` had no `source_confidence` column (the plan
  assumed it did — only `market_sold_comps` carried it). Added in the same
  migration; the queue worker (the table's single writer) now persists it per
  snapshot. Historical rows stay null.
- `card_type` is normalized to the canonical finish vocabulary
  ('Normal'/'Holo'/'Reverse Holo') inside the view — tcgcsv's
  'Holofoil'/'Reverse Holofoil' map down — so the display layer reads one
  vocabulary across all three series. The chart's SUBTYPE_TO_FINISH mapping
  was deleted with the rewire.
- Scope note: CardDetailPage's graded-comps *table* still reads
  `graded_card_sold_comps` directly because it renders grading_company/grade,
  which are deliberately not part of the history contract. That is an
  existing event-detail read, not history plumbing; the freeze bars *new*
  table reads.

Per-card plans verified via EXPLAIN ANALYZE: all three union branches index
scans (idx_tcgplayer_price_snapshots_card_ingested,
idx_market_sold_snap_pokemon_ingested, idx_graded_card_sold_comps_card),
~37 ms cold on a 67-row card.

---

## 6. tcgcsv ingestion contract parity (~1–2 hr)

**Problem:** the PPT adapter has the right reliability posture — a strict
extractor that *refuses unknown shapes* rather than guessing
(`pokemon_price_tracker.ts`). tcgcsv is the catalog SSOT feeding 250k+ rows,
is volunteer-run with no SLA, and its parse path (`tcgcsv_product.ts` +
`pokemon-card-images-ingest`) predates that standard. A silent shape change
upstream (renamed price field, nulls where numbers were) is the single
highest-blast-radius data risk left: it would poison the catalog, deltas, Hot
24, and the outlier baseline in one nightly run.

**Change:**
- Audit `tcgcsv_product.ts` against the PPT standard: every consumed field
  gets an explicit type/range check (prices: finite, > 0, < $1 M — same
  bounds as `dollarsToCents()`); a group whose payload fails checks goes to
  `tcgcsv_ingest_failed_groups` with a `shape_mismatch` error rather than
  partially upserting.
- Add a run-level plausibility gate to the ingest: if a run would null or
  change > 40% of existing non-null prices in a group, fail the group instead
  of writing (upstream data bug until proven otherwise — the catalog keeps
  yesterday's prices, which is the stale-acceptable posture the grid already
  assumes).
- Jest fixtures in `__tests__/listingPipeline/tcgcsvProduct.test.ts`:
  recorded real payload + mutated payloads (missing field, string price,
  nulled block) asserting refusal, mirroring `pokemonPriceTracker.test.ts`.

**Acceptance:** a mutated fixture cannot produce a partial write; a synthetic
"prices all became null" group fails closed and surfaces in the failed-groups
panel and digest.

**Implementation note (2026-07-02, shipped):** landed as
`validateTcgcsvGroupPayload()` + `tcgcsvGroupPricePlausibility()` in
`tcgcsv_product.ts`, wired into `pokemon-card-images-ingest` ahead of any
upsert, with the digest WARN `catalog_failed_groups` in `20260702160000`.
One refinement to the spec: the plausibility gate counts a price as "changed"
only on a **material** shift (> 50% relative), not any delta — cent-level
daily market drift can legitimately touch most of a volatile group, and
counting it would fail healthy groups closed every run. Nulls always count;
an all-null run or a 100x unit-shift bug trips the gate either way
(min sample 5 existing non-null prices). A failed `/prices` fetch now also
fails the group closed — previously it proceeded and would have nulled every
stored price in the group. Verified in dev: synthetic failed group produced
the digest WARN + sample; a real group (1533, 62 rows) passed the gates
cleanly.

---

## 7. Carry-forward from DATA_CONFIDENCE_PLAN (unchanged, re-sequenced)

- **Item 5 — disappearance confidence calibration:** unchanged scope; run it
  *after* item 3 above so calibration reads a structurally-verified base. Its
  output (±X% at 80% claim) is Seller Pro marketing material as much as
  engineering.
- **Item 4 — grid confidence surfacing:** absorbed into the display phase as
  its first ticket; combine with item 1's flagged state so the grid ships
  source + sample + flag in one pass.

---

## Freeze criteria (exit from the data layer)

The data layer is **frozen** when all four hold:

1. `data_health_digest.healthy = true` for **14 consecutive days** (no
   criticals, no warns — including the new structural checks from item 3).
2. Item 1 shipped: nothing detected-implausible renders unmarked.
3. Item 5's contract view is the *only* history surface the frontend reads.
4. The calibration number exists (Confidence item 5), even if unflattering —
   known accuracy beats assumed accuracy.

After freeze: display-phase work may add read models/views over existing
tables but may not add pipeline writers, sources, or cron ingest jobs without
reopening this plan.

---

## Effort summary

| # | Item | Effort | Type | Depends on |
|---|------|--------|------|------------|
| 1 | Outlier servability guard | ~1–1.5 hr | View + frontend | — |
| 2 | Schema-drift CI tripwire | ~1 hr | CI workflow | — |
| 3 | Structural digest checks | ~45 min | SQL (digest fn) | `20260702121000` |
| 4 | Retention policy + size metrics | ~1 hr | SQL + docs | `20260702121000` |
| 5 | Unified price-history view | ~1.5–2 hr | SQL view + chart | — |
| 6 | tcgcsv contract parity | ~1–2 hr | TS + tests | — |
| 7 | Confidence items 5 → 4 | per original plan | — | item 3 |

**Recommended sequence:** 1 → 2 → 3 → 4 (one sitting: everything protective)
→ 6 (highest blast-radius risk) → 5 (the display bridge) → Confidence 5 →
14-day green window → freeze → display phase opens with Confidence 4.

Total new build: roughly **7–9 focused hours** plus the waiting period.
