# `tcgplayer_price_snapshots` Retention Decision

**Date:** 2026-07-14
**Status:** LARGELY RESOLVED by the Pro upgrade (2026-08-20). This doc's own
recommended resolution — the **Supabase Pro tier upgrade (8 GB)**, see the body
below — was executed: the project moved off the 500 MB free tier to Pro (8 GB,
~0.8 GB used) on 2026-08-20. The unbounded ≥99¢ growth (~1.5–4 MB/day) is no
longer a disk-runway emergency; at ~2 GB/yr it fits comfortably in 8 GB (which
also auto-scales). An explicit age cap is now a *nice-to-have* for keeping
`card_price_history` queries fast, not a disk necessity. The disk guard was
recalibrated to 8 GB in `20261014000000`. Originally: *Open — decision not yet
made, digest now enforces a revisit trigger. The 2026-07-24 sub-99¢ exclusion +
purge (see the addendum at the bottom) bought substantial runway but is **not**
the age cap this doc leaves open; the ≥99¢ tier still grows ~1.5–4 MB/day.*
**Context:** Phase 4c of the production-readiness remediation plan (that plan's
working doc, `TEMP.md`, has since been deleted; its surviving decisions live in
this file and in `docs/DATABASE.md`)

---

## The problem

`tcgplayer_price_snapshots` is the change-log of TCGplayer prices per
card+finish (`card_price_history`'s `series='tcgplayer'` branch). It is the
largest table in the database — as of the 2026-07-10 disk-space
investigation it was ~58% of total disk usage on the free tier, at ~82 MB
before the `20260703045951` no-op-suppression fix and needing a `VACUUM
FULL` to 29 MB after. It has grown unbounded since.

Two pruning mechanisms already exist, and neither caps growth by age:

- `prune_tcgplayer_price_snapshots(48)` (pg_cron every 6 h) collapses rows
  older than 48 h down to **1 row per card per day** — a dedup, not an
  age-based delete. A card with a stable price for a year still keeps ~365
  rows forever.
- The `20260723010000` migration shrank the primary key from `uuid` to
  `bigint generated always as identity`, reclaiming ~56 MB. This was a
  **one-time win** (the table had zero external dependents — no FKs,
  `card_price_history` and the insert path never reference the PK) — it does
  not change the ongoing growth rate, which is roughly **3 MB/day**.

Per CLAUDE.md's retention policy, `market_sold_comp_snapshots`,
`market_observed_sales`, and `graded_card_sold_comps` are **permanent by
policy** — they're the historical product and moat, never pruned without a
plan doc. `tcgplayer_price_snapshots` was deliberately **not** given that
status; it's simply undecided. Left alone, it silently keeps eating the
disk budget until a project hits its plan's storage ceiling — which, on the
free tier, becomes an outage (write failures), not a line item.

## What this change adds (not a decision — a tripwire)

Migration `20260731000000_snapshot_retention_threshold.sql` adds a `warn`
issue to `run_data_health_digest()` — `snapshot_retention_threshold` — when
`tcgplayer_price_snapshots`'s total on-disk size (table + indexes + toast,
already tracked in `metrics.table_size_bytes`) exceeds **400 MB**. That
number is an early-warning buffer chosen below Supabase's documented
free-tier database size ceiling, given the table was already the single
largest consumer of disk at the 2026-07-10 investigation — **not** a
measurement of the table's actual current size (this pass had no live DB
access to read it). Retune `v_snapshot_size_warn_bytes` in that migration's
`run_data_health_digest()` once the operator confirms the project's actual
plan tier and disk headroom.

This does **not** prune anything and does **not** decide the question below
— it exists purely so the decision doesn't keep getting silently deferred
(the failure mode this table has been in since 2026-07-02).

## The actual decision (still open — needs the operator)

Two paths, not mutually exclusive:

1. **Upgrade to a paid Supabase tier** with more disk headroom. Buys time,
   doesn't change the underlying unbounded-growth shape — the table still
   grows ~3 MB/day forever and eventually re-triggers the same conversation
   at a higher ceiling.
2. **Cap history age.** E.g. prune snapshots older than N months (180 d? 1
   yr?) the same way `market_rss_active_observations` is pruned to 30 days
   and `dashboard_hot_mover_entries` to 90. This is a **product** decision,
   not just an ops one: `PriceHistoryChart.tsx` and the public SEO price
   pages read `card_price_history`'s `tcgplayer` branch directly — capping
   age caps how far back a price-history chart can ever show. Long-tenure
   collectors evaluating a card's multi-year trend would lose data that
   currently exists.

A hybrid is plausible: keep full daily resolution for N months, then
degrade to weekly/monthly resolution beyond that (rewrite older rows to a
coarser cadence instead of deleting them outright) — more implementation
work, preserves long-range trend shape without full granularity.

**Recommendation for whoever picks this up next:** don't decide this from
disk pressure alone. Check how often `PriceHistoryChart.tsx`'s date range
actually gets used beyond a few months (no instrumentation for this exists
today — would need adding), and confirm the project's actual current disk
usage/plan headroom (this pass could not — see the CLI limitation noted in
`TEMP.md` Phase 3b) before picking a specific cutoff.

## Non-decision, deliberately

No prune was added in this pass. Per the retention policy in CLAUDE.md,
adding one without this doc being resolved would be exactly the kind of
silent, undiscussed retention change that policy exists to prevent.

---

## Addendum — 2026-07-16 live measurements (disk-space triage session)

The live numbers this doc asked for, measured directly against the hosted DB:

- **Database total: 488 MB before the triage, 402 MB after** — against the
  free tier's ~500 MB ceiling. The 86 MB reclaimed came from (a) `REINDEX
  INDEX CONCURRENTLY` on this table's two big composite indexes plus the four
  `market_rss_active_observations` indexes (all were at 62–67% leaf density,
  33–50% fragmentation per `pgstatindex`; the `pgstattuple` extension was
  enabled for the measurement), and (b) dropping
  `market_rss_active_observations.listing_url` + `VACUUM FULL` (migration
  `20260808000000` — that column was 45 MB of derivable URL cruft, no data
  loss). **Neither touched a single snapshot row — the retention question
  below is still open.**
- **This table: 206 MB → 180 MB after reindex** (82 MB heap / 98 MB indexes).
  749k rows spanning 2026-04-29 → today (78 days). Zero dead tuples — the
  no-op-suppression fix is holding; this is real data, not bloat.
- **Growth rate: ~12.7k rows/day post-dedup** (measured across 2026-07-07 →
  07-13, stable 11.7k–13.8k), i.e. ~40% of the 32k-card catalog changes price
  on any given day. At ~275 bytes/row all-in that's **~2.6–3.5 MB/day** —
  consistent with the doc's original ~3 MB/day estimate.
- **Projection:** uncapped, this table alone crosses the 400 MB digest
  tripwire around **late September 2026**, and the *database* re-hits the
  free-tier ceiling well before that (~1 month at current growth from
  402 MB). A 90-day daily-resolution cap stabilizes the table around ~315 MB
  — still too big for free tier. Even the doc's hybrid (90 d daily + weekly
  thereafter) only slows, not caps, the total below the free ceiling.
- **Implication:** on the free tier there is no retention policy that both
  preserves multi-month daily history and fits the disk budget. If the
  historical product is non-negotiable (the operator's stated position,
  2026-07-16), the realistic resolution is the **Pro tier upgrade** (8 GB —
  years of headroom at 3 MB/day), with thinning kept in reserve. Still
  unmeasured: how often chart date ranges beyond a few months actually get
  used (no instrumentation yet).

---

## Addendum — 2026-07-24: low-value exclusion resolves the free-tier squeeze (without an age cap)

The "no retention policy fits the free tier while preserving multi-month daily
history" conclusion above assumed *all* history is worth keeping. It isn't.

Measured 2026-07-24: **52.8% of `tcgplayer_price_snapshots` (449,327 of
850,535 rows) belonged to 20,972 card/finishes whose TCGplayer price has never
reached 99¢** — the exact sub-$1 bulk commons the low-value rule
(`20260905000000`) already excludes from sold/BIN fetching. The catalog ingest
was just still logging their daily sub-dollar wobble.

Migration `20260913000000_low_value_snapshot_exclusion.sql`:
- **Ongoing:** `insert_tcgplayer_snapshots_if_changed()` skips the history insert
  when the incoming price is `< 99¢` (current price still updates on
  `pokemon_card_images`, so the recovery clear-trigger is unaffected). This
  roughly **halves** the ~12.7k-rows/day growth.
- **One-time purge:** deleted the 449k never-≥99¢ rows, then `VACUUM (FULL,
  ANALYZE)`.

Result: `tcgplayer_price_snapshots` 204 MB → 96 MB; **database 506 MB → 399 MB**
— back under the 500 MB free-tier ceiling with ~100 MB headroom, and growing at
~half the old rate.

This is deliberately **not** the age cap this doc left open — it deletes nothing
from any card ever worth ≥ $0.99, so it doesn't touch the multi-year-trend
history that made the age cap a product decision. The age cap (and the Pro
upgrade) remain in reserve: this buys substantial runway but the ≥99¢ tier still
grows ~1.5–4 MB/day, so the ceiling conversation recurs eventually — just much
later.
