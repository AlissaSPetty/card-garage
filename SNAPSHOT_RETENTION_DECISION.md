# `tcgplayer_price_snapshots` Retention Decision

**Date:** 2026-07-14
**Status:** Open — decision not yet made, digest now enforces a revisit trigger
**Context:** Phase 4c of the production-readiness remediation plan (`TEMP.md`)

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
