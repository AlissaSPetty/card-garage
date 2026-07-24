-- market_observed_qty_poll_targets: priority-tiered short-circuit rewrite.
--
-- Problem (2026-07-23 data-health incident): market-observed-qty-poll was
-- returning HTTP 500 `canceling statement due to statement timeout` on nearly
-- every cron tick (07-17/19/21/23), freezing qty_delta_30d at ~52 — the
-- high-confidence (1.0) real-sale ground truth the moat + calibration depend on.
--
-- Root cause: the single-CTE version ran `distinct on (ebay_item_id)` over the
-- ENTIRE 7-day window of market_rss_active_observations, then ordered the whole
-- candidate set by (is_newest, is_hot, last_polled) BEFORE applying LIMIT — so
-- p_limit never pushed down. That window grew 69 MB -> 175 MB (245,683 rows) in
-- one week, and the `>= $3 OR newest OR hot` predicate pruned almost nothing, so
-- the dedupe+sort scaled with the table. Measured on prod: 8.7s for p_limit := 5.
--
-- Fix: the poll only needs `p_limit` (40) targets, and priority is strictly
-- newest-set -> hot-mover -> least-recently-polled. Newest-5-sets + 24 hot movers
-- is a tiny slice of the catalog, so:
--   Tier 1+2 (newest+hot): drive FROM the small qualifying card-id set into
--     idx_market_rss_active_obs_pokemon_observed — dedupes a few thousand obs,
--     not 245k. Fills p_limit in the overwhelming common case.
--   Tier 3 (broad >= $3 pool): the old expensive scan, but now executed ONLY
--     when tiers 1+2 returned fewer than p_limit (a quiet-period rarity), and
--     only for the remaining slots.
--
-- Output columns, tier priority, and last_polled ordering are byte-equivalent to
-- 20260818000000: booleans is_newest/is_hot partition candidates into exactly the
-- three tiers, each internally ordered by last_polled asc nulls first, so
-- concatenating tier1+2 (limit p_limit) then tier3 (limit remainder) reproduces
-- the original global `order by is_newest desc, is_hot desc, last_polled ... limit`.
-- ebay_item_id -> listing -> single card is 1:1, so no candidate spans tiers.
--
-- Band-aid caveat: a function-level `set statement_timeout` was requested but is
-- deliberately kept modest (30s) as a self-limiting fail-fast ceiling only. Per
-- the data-health-digest incident (see 20260902000000 / the pg_cron table note in
-- CLAUDE.md) and an empirical local test, a function's proconfig statement_timeout
-- CANNOT extend a statement already in flight — PostgREST arms service_role's
-- timeout on the outer `select ... from market_observed_qty_poll_targets(...)`
-- before this body runs. Raising service_role's role-level timeout instead was
-- rejected: the sold-comps-queue-worker legitimately runs up to 140s as
-- service_role and a low global floor would kill it. The rewrite (sub-second) is
-- the actual fix; the 30s ceiling just makes any future regression fail fast.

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
  v_newest text[];
  v_got    int;
begin
  select coalesce(array_agg(card_set), '{}')
    into v_newest
  from public.newest_release_card_sets(5);

  -- Tier 1 + 2: newest-set and hot-mover observations. Driven from the small
  -- qualifying card-id set so only their observations are scanned.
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
    order by o.ebay_item_id, o.observed_at desc
  )
  select ob.ebay_item_id, ob.pokemon_card_image_id, ob.card_type, ob.price_cents
  from obs ob
  left join lateral (
    select max(q.observed_at) as last_polled
    from public.market_listing_qty_observations q
    where q.ebay_item_id = ob.ebay_item_id
  ) lp on true
  order by ob.is_newest desc, ob.is_hot desc, lp.last_polled asc nulls first
  limit p_limit;

  get diagnostics v_got = row_count;
  if v_got >= p_limit then
    return;
  end if;

  -- Tier 3: broad >= $3 pool (not newest, not hot). Only fills the remaining
  -- slots, and only runs at all when tiers 1+2 came up short.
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
    order by o.ebay_item_id, o.observed_at desc
  )
  select r.ebay_item_id, r.pokemon_card_image_id, r.card_type, r.price_cents
  from rest r
  left join lateral (
    select max(q.observed_at) as last_polled
    from public.market_listing_qty_observations q
    where q.ebay_item_id = r.ebay_item_id
  ) lp on true
  order by lp.last_polled asc nulls first
  limit (p_limit - v_got);
end;
$$;

-- Re-assert the internal-function grant posture (invariant #9). create or replace
-- preserves ACLs on a same-signature function, but state it explicitly since the
-- language changed sql -> plpgsql.
revoke execute on function public.market_observed_qty_poll_targets(int) from public, anon, authenticated;
grant execute on function public.market_observed_qty_poll_targets(int) to service_role;
