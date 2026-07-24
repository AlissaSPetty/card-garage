-- Make admin_sold_source_summary freshness recheck-aware.
--
-- Problem: the view measured freshness purely off market_sold_comps.updated_at,
-- but a verified-empty re-check deliberately does NOT bump updated_at. See
-- _shared/listing/market_sold_comps_ingest_card.ts — when a still-empty result
-- comes back for a card that already has a row, the worker updates only
-- last_checked_at / last_verified_empty_at so last-known-good values survive and
-- no snapshot/dead-letter churn is generated.
--
-- Consequence: an empty-result placeholder (source null, sample_size 0,
-- average_price_cents null) is created once, its updated_at freezes forever, and
-- it counts as "stale >21d" from then on no matter how recently the worker
-- confirmed it. The count could only ever grow. Measured on prod 2026-07-24:
-- 6,605 rows flagged stale, of which 6,538 (99.0%) were empty placeholders and
-- 1,048 had actually been re-checked within 7 days. Only 67 rows carried a real
-- price that was genuinely stale — and zero of those had a recent check, so the
-- pipeline was healthy while the tile read as a permanent red failure.
--
-- Fix, two parts:
--   1. Age rows off coalesce(last_checked_at, updated_at) so a confirmed-empty
--      recheck counts as fresh. last_checked_at is only null for rows written
--      before that column existed (4 rows on prod), hence the coalesce.
--   2. Split the empty placeholders out of the headline, and expose
--      priced_stale_21d — rows that carry an actual average_price_cents and have
--      not been touched in 21 days. That is the number that indicates a real
--      staleness problem; everything else is the Hot 24 / newest-set refresh gate
--      (invariant #5) plus empty-dormancy parking working as designed.
--
-- Grouped by source with the operator predicate, so non-operators see zero rows
-- (canonical posture from 20260702120000 / 20260716000000).

drop view if exists public.admin_sold_source_summary;

create view public.admin_sold_source_summary as
select
  coalesce(source, 'legacy')                                             as source,
  count(*)::int                                                          as total,
  count(*) filter (
    where coalesce(last_checked_at, updated_at) > now() - interval '7 days'
  )::int                                                                 as fresh_7d,
  count(*) filter (
    where coalesce(last_checked_at, updated_at)
            between now() - interval '21 days' and now() - interval '7 days'
  )::int                                                                 as aging_21d,
  count(*) filter (
    where coalesce(last_checked_at, updated_at) < now() - interval '21 days'
  )::int                                                                 as stale_21d,
  -- Verified-empty placeholders: no price was ever found for this card+finish.
  -- Carried separately so they stop masquerading as stale price data.
  count(*) filter (where sample_size = 0)::int                           as empty_placeholders,
  -- Rows with real price data that genuinely have not been refreshed in 21 days.
  -- This is the actionable staleness signal.
  count(*) filter (
    where average_price_cents is not null
      and coalesce(last_checked_at, updated_at) < now() - interval '21 days'
  )::int                                                                 as priced_stale_21d,
  max(updated_at)                                                        as most_recent_updated_at,
  max(coalesce(last_checked_at, updated_at))                             as most_recent_checked_at
from public.market_sold_comps
where (select public.is_operator())
group by coalesce(source, 'legacy')
order by total desc;

grant select on public.admin_sold_source_summary to authenticated;

comment on view public.admin_sold_source_summary is
  'Operator-gated sold-comp freshness by source. Ages rows off coalesce(last_checked_at, updated_at) because verified-empty rechecks bump last_checked_at only — see 20260914000000. empty_placeholders counts sample_size=0 rows (no price ever found); priced_stale_21d is the actionable staleness signal.';
