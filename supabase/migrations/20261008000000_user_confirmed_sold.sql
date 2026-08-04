-- User-confirmed sold — "Mark sold" on a deal card.
--
-- A signed-in user viewing a deal (an active BIN listing priced under the
-- card+finish sold comp) can assert the listing sold. The market-listing-mark-
-- sold Edge Function corroborates that assertion with a Browse getItem call
-- (404/410 or available-qty 0 = the listing is gone) and, when corroborated:
--   1. records the listing as ended  -> market_listing_qty_ended (so the deal
--      drops off market_deal_finder, below), and
--   2. records the BIN price as a real sale -> market_observed_sales with the
--      NEW method 'user_confirmed', then force-enqueues the card so the sold
--      queue worker (still the ONLY writer of market_sold_comps, invariant #1)
--      aggregates it into the comp on its next pass.
--
-- This is a deliberate, narrow, human-gated extension of invariant #2 ("the
-- React app is read-only for sold comps; no user-triggered refresh"): the app
-- never writes market_sold_comps, and the enqueue is rate-limited + requires a
-- signed-in JWT + a getItem corroboration. It is NOT the disappearance
-- inference removed in 20260928000000 — that inferred a sale from a machine
-- observing absence across crawl passes (measured <1% precision); this records
-- a sale a human looked at and confirmed, with getItem confirming the listing
-- is actually gone.

-- ---------------------------------------------------------------------------
-- 1. Widen the method CHECK to admit 'user_confirmed'.
--    20260928000000 narrowed it to exactly 'qty_delta' when it removed the
--    disappearance method. We add a second permitted value, nothing more.
-- ---------------------------------------------------------------------------
alter table public.market_observed_sales
  drop constraint if exists market_observed_sales_method_check;
alter table public.market_observed_sales
  add constraint market_observed_sales_method_check
  check (method in ('qty_delta', 'user_confirmed'));

-- One user_confirmed sale per listing, ever. A listing sells once; without
-- this a user could re-click "Mark sold" and stack duplicate sale events (and
-- repeatedly re-seed the comp). qty_delta is exempt — a multi-quantity listing
-- can legitimately produce several deltas over its life.
create unique index if not exists uq_market_observed_sales_user_confirmed
  on public.market_observed_sales (ebay_item_id)
  where method = 'user_confirmed';

-- ---------------------------------------------------------------------------
-- 2. Expose a user_confirmed_count on the observed summary so the sold-queue
--    worker's observed fallback can treat a human-confirmed sale as sufficient
--    on its own (sample >= 1), where qty_delta still needs the usual >= 3.
--
--    CREATE OR REPLACE VIEW may append trailing columns; every existing column
--    is reproduced verbatim from 20260928000000. The view already aggregates
--    ALL methods (no method filter), so user_confirmed events already flow into
--    sample_size / the median price — this only surfaces how many there are.
-- ---------------------------------------------------------------------------
create or replace view public.market_observed_sold_summary as
  select
    pokemon_card_image_id,
    card_type,
    count(*)::integer as sample_size,
    round(percentile_cont(0.5) within group (order by price_cents::double precision))::integer
      as average_price_cents,
    min(price_cents) as min_price_cents,
    max(price_cents) as max_price_cents,
    (array_agg(price_cents order by observed_at desc))[1] as most_recent_price_cents,
    max(observed_at) as most_recent_observed_at,
    round(sum(confidence * quantity) / nullif(sum(quantity), 0)::numeric, 2)::numeric(4,3)
      as confidence_avg,
    round(
      percentile_cont(0.75) within group (order by price_cents::double precision)
      - percentile_cont(0.25) within group (order by price_cents::double precision)
    )::integer as price_spread_cents,
    count(*) filter (where method = 'user_confirmed')::integer as user_confirmed_count
  from public.market_observed_sales o
  where observed_at > now() - interval '90 days'
  group by pokemon_card_image_id, card_type;

-- NOTE on run_data_health_digest(): its v_qty_delta_30d metric counts
-- market_observed_sales rows of ANY method in the 30d window (it was renamed
-- from a per-method share to "the whole observed-sales rate" in 20260928000000),
-- so user_confirmed events now count there too. That is only a contextual
-- number in the moat_stalled WARN detail; the WARN itself triggers off
-- v_qty_delta_newest, which stays filtered to method = 'qty_delta'. So a real
-- qty_delta stall still fires correctly — user_confirmed events cannot mask it.
-- Left unmodified on purpose to avoid rewriting the ~500-line digest function.

-- ---------------------------------------------------------------------------
-- 3. Drop ended listings out of the deal finder.
--    Once a listing is recorded ended (by the qty poll's 404/410 OR by a user
--    marking it sold), it must stop showing as a live deal — a dead "go buy it
--    now" link is worse than an absent row (the view's own rationale).
--
--    market_deal_finder is security_invoker + anon-readable (affiliate link
--    surface), so this subquery reads market_listing_qty_ended as the querying
--    role — see step 4 for the anon grant that keeps the view working for
--    logged-out visitors.
-- ---------------------------------------------------------------------------
create or replace view public.market_deal_finder
with (security_invoker = true)
as
select
  r.pokemon_card_image_id,
  r.card_type,
  pci.name,
  pci.card_set,
  pci.card_number,
  pci.series,
  pci.rarity,
  pci.image_url,
  pci.tcgplayer_price_cents,
  r.average_price_cents          as bin_price_cents,
  r.listing_url                  as bin_listing_url,
  r.ebay_item_id                 as bin_ebay_item_id,
  r.updated_at                   as bin_updated_at,
  s.average_price_cents          as sold_avg_cents,
  s.sample_size                  as sold_sample_size,
  s.source                       as sold_source,
  coalesce(s.last_checked_at, s.updated_at) as sold_checked_at,
  s.average_price_cents - r.average_price_cents as savings_cents,
  round(
    (1 - (r.average_price_cents::numeric / s.average_price_cents)) * 100
  )::int as discount_pct
from public.market_rss_cards r
join public.market_sold_comps s
  on s.pokemon_card_image_id = r.pokemon_card_image_id
 and s.card_type = r.card_type
join public.pokemon_card_images pci
  on pci.id = r.pokemon_card_image_id
where r.pokemon_card_image_id is not null
  and r.average_price_cents is not null
  and r.average_price_cents > 0
  and r.listing_url is not null
  and r.updated_at >= now() - public.deal_finder_max_bin_age()
  -- Confirmed-ended listings drop off immediately (qty poll 404/410 or a user
  -- "Mark sold"). No-op when r.ebay_item_id is null (nothing to match on).
  and not exists (
    select 1 from public.market_listing_qty_ended e
    where e.ebay_item_id = r.ebay_item_id
  )
  -- A sold comp with no observed sales is a placeholder, not a baseline.
  and s.sample_size > 0
  and s.average_price_cents is not null
  -- Sub-$0.99 comps are bulk "pick-a-card" pricing, not a real baseline —
  -- same threshold as low_value_guard.ts / admin_sold_comp_outliers.
  and s.average_price_cents >= 99
  -- Don't build a buy recommendation on a comp we'd flag as bad data
  -- elsewhere (same guard admin_sold_comp_outliers uses).
  and public.sold_comp_ratio_ok(s.average_price_cents, pci.tcgplayer_price_cents)
  -- The deal band. Upper bound 0.80 = at least 20% under comp.
  -- Lower bound 0.25 is a bad-data floor, NOT conservatism: a BIN at <25% of
  -- the sold average is nearly always a damaged copy, a proxy/lot listing, or
  -- a mismatched title — surfacing those as "great deals" would be the fastest
  -- way to lose a user's trust.
  and (r.average_price_cents::numeric / s.average_price_cents) between 0.25 and 0.80;

grant select on public.market_deal_finder to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. market_listing_qty_ended must be anon-readable for the deal view.
--    The view is security_invoker, so an anon caller runs the not-exists
--    subquery as anon; without a grant + policy that raises "permission denied"
--    and breaks /deals for logged-out visitors entirely. The table records
--    only ended eBay item ids (no user data) — safe to expose, and consistent
--    with the public/affiliate posture of the BIN tables it sits beside.
-- ---------------------------------------------------------------------------
grant select on public.market_listing_qty_ended to anon;
drop policy if exists "anon read" on public.market_listing_qty_ended;
create policy "anon read" on public.market_listing_qty_ended
  for select to anon using (true);
