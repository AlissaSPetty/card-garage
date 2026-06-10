-- ---------------------------------------------------------------------------
-- Phase 0 of SOLD_COMPS_RELIABILITY_PLAN.md — no-overwrite semantics.
--
-- Context: eBay decommissioned the Finding API (2025-02-05). Throttle/error
-- responses (HTTP 200 + ack=Failure) were being parsed as "no sold items",
-- which overwrote good averages with null and parked cards in the 365-day
-- dormant tier. The worker now:
--   * keeps last-known-good values on empty results and bumps last_checked_at
--   * parks cards dormant only after 3 consecutive verified-clean empties,
--     tracked in consecutive_empty_sold_count
-- ---------------------------------------------------------------------------

-- When the sold path last checked eBay for this (card, finish), regardless of
-- whether the stored value changed. updated_at continues to track when the
-- stored value itself was last refreshed by a result with data.
alter table public.market_sold_comps
  add column if not exists last_checked_at timestamptz;

-- Consecutive verified-clean empty results across the card's finishes.
-- Incremented on each clean empty, reset to 0 by any finish returning data.
alter table public.pokemon_card_market_refresh
  add column if not exists consecutive_empty_sold_count int not null default 0;

-- Un-park cards wrongly sent dormant by the throttle-as-empty bug: anything
-- scheduled more than 90 days out was parked by the old single-empty rule
-- (dormant = 365 days; legitimate tiers max out at 30). Make them due now —
-- they will not flood anything because the background sweep is paused
-- (20260610110000) and hot-mover enqueue has its own gate; this simply
-- restores correct ordering for when sweeps resume.
update public.pokemon_card_market_refresh
  set next_sold_refresh_at = now(),
      consecutive_empty_sold_count = 0
  where next_sold_refresh_at > now() + interval '90 days';
