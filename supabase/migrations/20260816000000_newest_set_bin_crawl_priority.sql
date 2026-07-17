-- ---------------------------------------------------------------------------
-- Newest-set BIN crawl priority + 12h sold-refresh dedupe for newest sets
-- ---------------------------------------------------------------------------
-- Closes the last launch-week freshness gap (2026-07-17, ME05: Pitch Black):
-- BIN observations are the raw material for the whole observed-sales pipeline
-- (market_observed_detect_disappearances() and the qty poller both require
-- market_rss_active_observations rows from the LAST 7 DAYS), but the
-- scheduled crawl cursor only picks cards whose next_active_refresh_at is
-- due — and a newly-crawled card gets +30 days, refresh_tier 'cold'. So a
-- launch-week card received scheduled BIN observation roughly MONTHLY unless
-- a user happened to open its detail page, starving disappearance inference
-- and leaving the qty poller (which since 20260813000000 polls newest-set
-- listings first) a stale target list for exactly the cards the launch-week
-- cadence exists for.
--
-- Two changes:
--   1. market_comps_next_cards(): cards in the 3 newest-released sets
--      (newest_release_card_sets(), same rule as 20260812000000/20260813000000)
--      are due once their last active ingest is > 1 day old — regardless of
--      next_active_refresh_at — and rank ahead of the tier ordering. Daily
--      BIN passes over ~a set's worth of cards fit easily inside the crawl's
--      existing 10-min cadence budget.
--   2. market_sold_enqueue_protected(): same-day dedupe 24h -> 12h. Its only
--      caller is the newest-set enqueuer, so this gives launch-week cards
--      2x/day sold refresh (worker throughput and the PPT hot_mover bucket
--      both have ample headroom; hot-mover Hot 24 enqueue is untouched).
-- ---------------------------------------------------------------------------

-- 1) BIN crawl cursor: newest-set cards due daily, ranked first --------------
-- Base body copied from 20260727000000_bulk_card_exclusion_and_dead_letter_fix.sql
-- (the last redefinition). Note the pre-existing keyset caveat: the cursor
-- filter compares (sort_ts, id) while the ORDER BY leads with rank columns —
-- unchanged in kind here (tier already led the ordering); the crawl tolerates
-- cross-rank pagination skew and self-heals on the next cycle.

create or replace function public.market_comps_next_cards(
  p_cursor_last_at timestamptz,
  p_cursor_id uuid,
  p_limit int
)
returns table (
  id uuid,
  name text,
  card_set text,
  card_number text,
  sort_ts timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with newest_sets as (
    select card_set from public.newest_release_card_sets(3)
  ),
  ranked as (
    select
      p.id,
      p.name,
      p.card_set,
      p.card_number,
      coalesce(r.last_active_ingest_at, 'epoch'::timestamptz) as sort_ts,
      r.refresh_tier,
      r.next_active_refresh_at,
      (p.card_set in (select card_set from newest_sets)) as is_newest
    from public.pokemon_card_images p
    inner join public.pokemon_card_market_refresh r
      on r.pokemon_card_image_id = p.id
    where p.tcgplayer_price_cents >= 100 or p.tcgplayer_price_cents is null
  ),
  due as (
    select * from ranked
    where next_active_refresh_at <= now()
       -- Newest-set override: due daily regardless of next_active_refresh_at
       -- (sort_ts is epoch-coalesced, so never-crawled cards are always due).
       or (is_newest and sort_ts < now() - interval '1 day')
  )
  select d.id, d.name, d.card_set, d.card_number, d.sort_ts
  from due d
  where
    (p_cursor_last_at is null and p_cursor_id is null)
    or ((d.sort_ts, d.id) > (p_cursor_last_at, p_cursor_id))
  order by
    case when d.is_newest then 0 else 1 end,
    case d.refresh_tier
      when 'hot' then 0
      when 'normal' then 1
      when 'cold' then 2
    end,
    d.sort_ts asc,
    d.id asc
  limit greatest(1, least(coalesce(p_limit, 1), 100));
$$;

comment on function public.market_comps_next_cards(timestamptz, uuid, int) is
  'Next page for Browse comps: newest-release-set cards first (due daily — they feed the observed-sales pipeline, which needs BIN observations < 7 days old), then due next_active_refresh_at by tier (hot first), stalest by last_active_ingest_at. Excludes sub-$1 bulk-listing cards except unpriced/new cards.';

grant execute on function public.market_comps_next_cards(timestamptz, uuid, int) to service_role;

-- 2) Newest-set sold-refresh dedupe: 24h -> 12h ------------------------------
-- Base body copied from 20260812000000_newest_release_sets_hot_treatment.sql;
-- only the dedupe interval changes.

create or replace function public.market_sold_enqueue_protected(
  p_card_id   uuid,
  p_card_type public.market_rss_card_type,
  p_priority  int
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last_ingest timestamptz;
begin
  select last_sold_ingest_at into v_last_ingest
    from public.pokemon_card_market_refresh
    where pokemon_card_image_id = p_card_id;

  -- 12h (not 24h): the only caller is the newest-set enqueuer, and
  -- launch-week cards accumulate new observed events intraday (20260816000000).
  if v_last_ingest is not null and now() - v_last_ingest < interval '12 hours' then
    return;
  end if;

  insert into public.market_sold_finish_queue (
    pokemon_card_image_id, card_type, priority, enqueued_at
  ) values (
    p_card_id, p_card_type, p_priority, now()
  )
  on conflict (pokemon_card_image_id, card_type) do update
    set priority = greatest(
          public.market_sold_finish_queue.priority,
          excluded.priority
        )
    where public.market_sold_finish_queue.lease_until is null
       or public.market_sold_finish_queue.lease_until < now();

  update public.market_sold_finish_queue
    set priority = greatest(priority, p_priority)
    where pokemon_card_image_id = p_card_id
      and card_type = p_card_type
      and lease_until is not null
      and lease_until >= now();
end;
$$;

grant execute on function public.market_sold_enqueue_protected(uuid, public.market_rss_card_type, int)
  to service_role;
