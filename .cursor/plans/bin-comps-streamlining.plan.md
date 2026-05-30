---
name: BIN comps streamlining
overview: Companion to sold-comps-streamlining. Applies the same architecture — queue-based single writer, pg_cron-driven, read-only frontend — to the BIN/Browse active comps path (market_rss_cards, market_rss_active_observations, market-comps-card-fetch). Deferred until sold-comps-streamlining Phases 1-3 are shipped and measured.
todos:
  - id: bin-phase-1
    content: "Phase 1 (read-only frontend): remove on-demand market-comps-card-fetch call on CardDetailPage mount; BIN section becomes DB read + realtime only"
    status: pending
  - id: bin-phase-2
    content: "Phase 2 (queue worker): market_bin_finish_queue table; bin enqueue/dequeue SQL functions; market-comps-queue-worker (SINGLE WRITER, advisory lock); delete market-comps-card-fetch edge function"
    status: pending
  - id: bin-phase-3
    content: "Phase 3 (dead letter automation): automate daily retry sweep of market_sold_finish_dead_letter — scan rows where retry_after <= now(), re-enqueue via market_sold_force_enqueue, clear retry_after. Apply same pattern to BIN dead letter table."
    status: pending
isProject: false
---

# BIN comps streamlining — companion plan

## Context

This plan is the direct counterpart to [sold-comps-streamlining](sold-comps_streamlining_fdaf2106.plan.md). It applies the same architectural principles to the BIN (Buy It Now / Browse API) active comps path:

- `market-comps-card-fetch` edge function → deleted, replaced by a queue worker
- `CardDetailPage` BIN section → read-only, no on-demand Edge call on mount
- `market-comps-ingest` → retained for the weekly full-catalog sweep (already scheduled via pg_cron in sold-comps Phase 3), but per-card on-demand path is removed

**Do not start this plan until sold-comps-streamlining Phases 1-3 are shipped and metrics are reviewed.**

## Differences from sold-comps architecture

- BIN comps use the Browse API (`searchBrowseBinListings` with OAuth client credentials), which already has retry/backoff (`MARKET_COMPS_BROWSE_MAX_RETRIES`, base 1200ms, cap 8000ms). No Phase 0 retry work needed.
- BIN comps have no equivalent of `dashboard_hot_movers` gating today — all cards are iterated. The queue worker will adopt the same hot-movers-only gate as sold comps, retiring the legacy full-catalog walk for per-card freshness.
- `market_rss_cards` and `market_rss_active_observations` are the target tables (not `market_sold_comps`). Same single-writer invariant applies.
- `recompute_pokemon_market_tiers` is used by the BIN path for tier assignment. Scheduling it via pg_cron should be included in this plan's Phase 2 or 3 — deferred from sold-comps-streamlining.

## Dead letter daily automation (Phase 3)

Both the sold comps and BIN dead letter tables share the same retry pattern. Phase 3 of this plan includes:

- Daily pg_cron sweep: `select * from market_sold_finish_dead_letter where retry_after <= now()` → re-enqueue each via `market_sold_force_enqueue(pokemon_card_image_id, card_type)` → clear `retry_after` on success.
- Same pattern for the BIN equivalent table once it is defined.
- Ops can manually set `retry_after = now()` on any dead letter row to force an immediate next-sweep attempt without waiting for the daily tick.

## Preconditions before starting

- [ ] Sold-comps-streamlining Phases 1-3 shipped and running in production.
- [ ] Queue worker advisory lock pattern validated in production (no overlapping invocations observed).
- [ ] `pg_net` rate limit headroom confirmed adequate for the additional worker tick load.
- [ ] `market-comps-card-fetch` usage on `CardDetailPage` measured — confirm it is the only remaining on-demand Edge call from the frontend for comps data.

## Out of scope for this plan

- TCGplayer ingest changes (already handled in sold-comps Phase 3).
- pg_cron infrastructure (already installed in sold-comps Phase 3).
- `market-comps-ingest` full-catalog weekly sweep (already scheduled in sold-comps Phase 3 via `market-comps-weekly-ingest`).
