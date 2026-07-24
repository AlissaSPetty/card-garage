-- market_observed_qty_poll_targets: reserve a revisit budget so qty_delta
-- ground truth can actually be produced.
--
-- Problem (2026-07-24): qty_delta_30d has been stuck at 52 and has produced
-- ZERO events since 2026-07-17, even though the poll itself is healthy —
-- ~200 qty observations/day are landing (40 targets x 6 ticks), the RPC
-- returns 200, and 20260905000001's timeout fix is applied and working.
--
-- Root cause: a qty_delta requires a PRIOR reading of the same listing.
-- market-observed-qty-poll/index.ts only emits an event when
--   `prevSold != null && qty.soldQuantity > prevSold`
-- i.e. the listing must be polled at least twice. But the target ordering is
-- `last_polled asc nulls first`, which always prefers NEVER-polled listings,
-- and the unpolled pool (a 459k-row, 30-day market_rss_active_observations
-- table, continuously refilled by the BIN crawl) can never be drained by
-- 240 polls/day. So targets are seen once and never revisited. Measured on
-- prod over 30 days (1,000-row sample, 734 distinct listings):
--
--     polled 1x: 620 listings   <-- 85%, structurally cannot emit an event
--     polled 2x:  52
--     polled 3x:  24
--     polled 5x:  24
--     polled 6x:  14
--
-- Compounding it, the newest-set tier-1 priority monopolizes every slot with
-- cheap bulk commons: 92% of listings polled in the last 7 days were under
-- $3 (median $1.59), single-quantity cards that don't decrement — they just
-- vanish, which the disappearance detector already catches. That is why the
-- rate decayed rather than breaking cleanly (38 events in days 30-14, 14 in
-- days 14-7, 0 since): each newest-set BIN crawl injects a fresh batch of
-- unpolled listings that jump the `nulls first` queue ahead of any revisit.
--
-- Fix: split the batch into a revisit budget and a first-look budget.
--   Tier R (60% of p_limit): listings that ALREADY have a reading, are still
--     live in the 7-day BIN window, and whose last reading is >= 12 h old.
--     Ordered multi-quantity-first (those decrement; a 1-of-1 listing usually
--     ends outright and getItem stops resolving), then oldest-reading-first.
--     Polling a listing resets its reading to now(), so it drops out of
--     eligibility for 12 h — the tier self-rotates and cannot pin one listing.
--   Tiers 1-3 (the remainder): unchanged newest-set -> hot-mover -> broad >=$3
--     first-look logic, now excluding anything already seeded so the two
--     budgets can never return the same listing twice in one batch.
-- Unfilled slots in either direction spill to the other, so a batch is still
-- p_limit rows whenever that many candidates exist.
--
-- Signature is deliberately UNCHANGED (p_limit int default 40). Adding a
-- second defaulted parameter would create an overload, and the edge function's
-- one-arg `.rpc(..., { p_limit })` call would then fail as ambiguous. The
-- 60/40 split is therefore a constant here, not a parameter.
--
-- Ordering change: the first-look tiers previously ordered by a lateral
-- `max(observed_at) from market_listing_qty_observations` (last_polled asc
-- nulls first). Those tiers now exclude every seeded listing, so that lateral
-- is NULL for all candidates by construction — dead weight, and it ran the
-- aggregate per candidate BEFORE the limit. Dropped, with `ebay_item_id` as a
-- deterministic tiebreaker: the pool drains in a stable order, and each poll
-- seeds a row that removes that listing from the tier on the next tick.
--
-- Cost: Tier R reads market_listing_qty_observations, which is tiny (3,985
-- rows live, 90-day retention, ~22k rows at steady state) and is covered by
-- idx_market_listing_qty_obs_item (ebay_item_id, observed_at desc); the
-- liveness check and the first-look anti-join are index lookups on
-- idx_market_rss_active_obs_ebay_item and that same index. No new index.
--
-- Budget: cadence and batch size are unchanged, so this still consumes
-- 240 of the 400/day browse_getitem_budget cap. Raising either is a separate
-- decision and is deliberately NOT bundled here.

create or replace function public.market_observed_qty_poll_targets(p_limit int default 40)
returns table (
  ebay_item_id          text,
  pokemon_card_image_id uuid,
  card_type             public.market_rss_card_type,
  price_cents           int
)
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '30s'
as $$
declare
  v_newest    text[];
  v_revisit   int;
  v_got       int;
  v_remaining int;
begin
  select coalesce(array_agg(card_set), '{}')
    into v_newest
  from public.newest_release_card_sets(5);

  -- Reserve 60% of the batch for revisits (24 of 40), leaving 40% to seed new
  -- listings. Always at least 1 so a small p_limit still makes progress.
  v_revisit := greatest(1, (p_limit * 60) / 100);

  -- ---------------------------------------------------------------------
  -- Tier R: revisit already-seeded listings. This is the only tier that can
  -- produce a qty_delta event, because it is the only one with a prior row.
  -- ---------------------------------------------------------------------
  return query
  with latest as (
    select distinct on (q.ebay_item_id)
      q.ebay_item_id,
      q.pokemon_card_image_id,
      q.card_type,
      q.price_cents,
      q.available_quantity,
      q.observed_at
    from public.market_listing_qty_observations q
    where q.observed_at > now() - interval '14 days'
    order by q.ebay_item_id, q.observed_at desc
  )
  select l.ebay_item_id, l.pokemon_card_image_id, l.card_type, l.price_cents
  from latest l
  where l.observed_at < now() - interval '12 hours'
    and exists (
      select 1
      from public.market_rss_active_observations o
      where o.ebay_item_id = l.ebay_item_id
        and o.observed_at > now() - interval '7 days'
    )
  order by (coalesce(l.available_quantity, 1) > 1) desc, l.observed_at asc
  limit v_revisit;

  get diagnostics v_got = row_count;
  v_remaining := p_limit - v_got;
  if v_remaining <= 0 then
    return;
  end if;

  -- ---------------------------------------------------------------------
  -- Tier 1 + 2: first look at newest-set and hot-mover listings. Driven from
  -- the small qualifying card-id set so only their observations are scanned
  -- (see 20260905000001 — this shape is what keeps the query sub-second).
  -- ---------------------------------------------------------------------
  return query
  with target_cards as (
    select c.id,
           bool_or(c.is_newest) as is_newest,
           bool_or(c.is_hot)    as is_hot
    from (
      select pci.id, true as is_newest, false as is_hot
      from public.pokemon_card_images pci
      where pci.card_set = any (v_newest)
      union all
      select hm.pokemon_card_image_id as id, false, true
      from public.dashboard_hot_movers hm
    ) c
    group by c.id
  ),
  obs as (
    select distinct on (o.ebay_item_id)
      o.ebay_item_id,
      o.pokemon_card_image_id,
      o.card_type,
      o.price_cents,
      t.is_newest,
      t.is_hot
    from public.market_rss_active_observations o
    join target_cards t on t.id = o.pokemon_card_image_id
    where o.ebay_item_id is not null
      and o.observed_at > now() - interval '7 days'
      -- Never re-seed something Tier R owns.
      and not exists (
        select 1
        from public.market_listing_qty_observations q
        where q.ebay_item_id = o.ebay_item_id
      )
    order by o.ebay_item_id, o.observed_at desc
  )
  select ob.ebay_item_id, ob.pokemon_card_image_id, ob.card_type, ob.price_cents
  from obs ob
  order by ob.is_newest desc, ob.is_hot desc, ob.ebay_item_id
  limit v_remaining;

  get diagnostics v_got = row_count;
  v_remaining := v_remaining - v_got;
  if v_remaining <= 0 then
    return;
  end if;

  -- ---------------------------------------------------------------------
  -- Tier 3: broad >= $3 pool (not newest, not hot). Still an expensive scan
  -- of the 7-day window, so it stays last and only fills leftover slots.
  -- ---------------------------------------------------------------------
  return query
  with rest as (
    select distinct on (o.ebay_item_id)
      o.ebay_item_id,
      o.pokemon_card_image_id,
      o.card_type,
      o.price_cents
    from public.market_rss_active_observations o
    join public.pokemon_card_images pci on pci.id = o.pokemon_card_image_id
    where o.ebay_item_id is not null
      and o.observed_at > now() - interval '7 days'
      and pci.tcgplayer_price_cents >= 300
      and not (pci.card_set = any (v_newest))
      and not exists (
        select 1 from public.dashboard_hot_movers hm
        where hm.pokemon_card_image_id = o.pokemon_card_image_id
      )
      and not exists (
        select 1
        from public.market_listing_qty_observations q
        where q.ebay_item_id = o.ebay_item_id
      )
    order by o.ebay_item_id, o.observed_at desc
  )
  select r.ebay_item_id, r.pokemon_card_image_id, r.card_type, r.price_cents
  from rest r
  order by r.ebay_item_id
  limit v_remaining;
end;
$$;

comment on function public.market_observed_qty_poll_targets(int) is
  'Targets for market-observed-qty-poll. Reserves 60% of p_limit for revisits '
  'of already-seeded, still-live listings (>= 12 h since last reading, '
  'multi-quantity first) — a qty_delta needs a prior reading, so this tier is '
  'the only source of confidence-1.0 ground truth. The remainder is first-look '
  'newest-set -> hot-mover -> broad >= $3, excluding already-seeded listings. '
  'Unfilled slots spill between the two budgets.';

-- Invariant #9: internal cron/worker-only definer function, not a client surface.
revoke execute on function public.market_observed_qty_poll_targets(int) from public, anon, authenticated;
grant  execute on function public.market_observed_qty_poll_targets(int) to service_role;
