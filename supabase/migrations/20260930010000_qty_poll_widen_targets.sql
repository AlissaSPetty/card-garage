-- Widen market_observed_qty_poll_targets: replace a broken liveness proxy with
-- real evidence, and stop sorting on a signal that carries no information.
--
-- Context: since 20260928000000 removed disappearance detection, qty_delta is
-- the ONLY producer of market_observed_sales. 95 lifetime events. Growing it is
-- the only available way to grow first-party sold data, and the poll's own
-- decision record (docs/decisions/DISAPPEARANCE_DETECTION_REMOVAL.md) names
-- widening target selection as the lever.
--
-- ---------------------------------------------------------------------------
-- Measurement (prod, 2026-07-30)
-- ---------------------------------------------------------------------------
-- The lever is NOT budget. The poll is the sole consumer of
-- browse_getitem_budget and runs at 240/400 calls/day — 60%, not the "~20%"
-- recorded in CLAUDE.md and the decision record (both corrected in this
-- change). Headroom is 160 calls/day, not 320.
--
-- The lever is Tier R supply. Tier R is the only tier that can emit an event
-- (a qty_delta needs a PRIOR reading of the same listing), and its eligible
-- pool is 68 listings:
--
--     seeded, last reading within 14 d ......... 1,759
--     passes the 12 h cooldown ................. 1,658
--     ALSO passes the 7 d liveness check ..........  68   <-- the constraint
--
-- The liveness check requires the listing to appear in a
-- market_rss_active_observations row from the last 7 days. That is BIN-crawl
-- presence, and the crawl takes ~12 days for a full catalog pass — longer than
-- the window it is being tested against. So of the 1,590 listings it excludes:
--
--     card not crawled at all in 7 d ........... 1,320  (83%)
--     card WAS crawled, listing absent .........   270  (17%)
--
-- For 83% the check is reading crawl cadence and can say nothing whatsoever
-- about the listing. And the remaining 17% rests on absence-from-a-crawl-pass,
-- which is exactly the inference 20260928000000 deleted after measuring 149 of
-- 150 such "endings" still live on eBay. Neither group is evidence of death.
--
-- Net effect today: the poll re-reads the same ~68 listings twice a day,
-- forever. 144 revisit slots/day drawn from a 68-listing pool with a 12 h
-- cooldown is close to the arithmetic maximum of that pool.
--
-- ---------------------------------------------------------------------------
-- Why the ordering must change AT THE SAME TIME
-- ---------------------------------------------------------------------------
-- Tier R orders `(coalesce(available_quantity,1) > 1) desc` — multi-quantity
-- first, on the reasoning that a 1-of-1 listing goes 1 -> 0 and vanishes with
-- no delta to read. Measured against the events actually produced:
--
--     productive listings, last reading multi-qty ....  19 of 89  (21.3%)
--     base rate, multi-qty across all seeded listings .        24.0%
--
-- Indistinguishable from the base rate — the sort key has no measurable
-- association with producing an event. The mechanism is visible in the data:
-- available_quantity is REMAINING quantity at the last reading, so a listing
-- that started at 5 and sold down to 1 now reads as single-quantity. The sort
-- systematically demotes the sellers who sold the most.
--
-- At today's pool of 68 that ordering is harmless — everything gets polled
-- either way. After the widening it becomes a HARD FILTER: 551 multi-quantity
-- listings would monopolize all 144 daily slots and single-quantity listings,
-- which produced 70 of the 89 events on record, would never be polled again.
-- Widening without this would make the poll worse, not better.
--
-- Replaced with oldest-reading-first alone: unbiased rotation, and it maximises
-- the accumulated sold-quantity delta per call.
--
-- ---------------------------------------------------------------------------
-- The latent budget leak this also fixes (ship these together)
-- ---------------------------------------------------------------------------
-- When getItem returns 404/410 the poll counts `ended` and inserts NOTHING. So
-- the listing's newest qty observation keeps its old observed_at, keeps passing
-- the 12 h cooldown, and is re-selected every tick — a dead listing burns one
-- call per tick until it ages out of the 14-day window. The liveness check is
-- currently masking this by accident. Removing the check without recording
-- endings would turn a masked leak into a live one across a 24x larger pool.
--
-- market_listing_qty_ended records what getItem actually said. That is
-- first-party evidence of an ending — the same distinction that separates
-- surviving qty_delta from the deleted detector. Note it is used ONLY to stop
-- polling: an ending is still never read as a sale (getItem cannot distinguish
-- sold from expired from cancelled), which is invariant-level and unchanged.
--
-- ---------------------------------------------------------------------------
-- Deliberately NOT bundled
-- ---------------------------------------------------------------------------
-- Batch size (40) and cadence (6x/day) are unchanged, exactly as 20260916000000
-- also declined to change them. Supply stops being the binding constraint here;
-- whether spending the remaining 160 calls/day helps is a separate question
-- that should be answered against the event rate this produces first. Changing
-- supply and spend in one step would make neither measurable.

-- ---------------------------------------------------------------------------
-- 1. Ended-listing evidence
-- ---------------------------------------------------------------------------
create table if not exists public.market_listing_qty_ended (
  ebay_item_id text primary key,
  ended_at     timestamptz not null default now(),
  http_status  int
);

comment on table public.market_listing_qty_ended is
  'Listings market-observed-qty-poll saw getItem return 404/410 for. Written by '
  'that function only; read by market_observed_qty_poll_targets to stop '
  'selecting them. An ending is NEVER read as a sale (getItem cannot tell sold '
  'from expired from cancelled) — this table exists solely to stop spending '
  'getItem calls on dead listings.';

alter table public.market_listing_qty_ended enable row level security;
create policy "service_role full access" on public.market_listing_qty_ended
  using (auth.role() = 'service_role');
create policy "authenticated read" on public.market_listing_qty_ended
  for select using (auth.role() = 'authenticated');
grant all    on public.market_listing_qty_ended to service_role;
grant select on public.market_listing_qty_ended to authenticated;

-- Retention mirrors market_listing_qty_observations (90 d). A row older than
-- that has no live counterpart left to suppress.
select cron.schedule(
  'market-listing-qty-ended-prune',
  '40 1 * * *',
  $cron$
    delete from public.market_listing_qty_ended
     where ended_at < now() - interval '90 days'
  $cron$
);

-- ---------------------------------------------------------------------------
-- 2. Target selection
-- ---------------------------------------------------------------------------
-- Signature deliberately unchanged (p_limit int default 40) — see
-- 20260916000000: a second defaulted parameter would create an overload and the
-- edge function's one-arg .rpc() call would become ambiguous. The 60/40 split
-- stays a constant here.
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

  v_revisit := greatest(1, (p_limit * 60) / 100);

  -- ---------------------------------------------------------------------
  -- Tier R: revisit already-seeded listings. The only tier that can produce
  -- a qty_delta event, because it is the only one with a prior reading.
  --
  -- Eligibility is now: seeded within 14 d, 12 h since the last reading, and
  -- not known-ended. The old 7 d market_rss_active_observations liveness check
  -- is GONE — it tested BIN-crawl presence against a window shorter than the
  -- ~12 d crawl cycle, so 83% of what it excluded was excluded for never
  -- having been re-crawled. Do not reintroduce it; getItem's own 404/410,
  -- recorded in market_listing_qty_ended, is the real signal.
  --
  -- Ordered oldest-reading-first ONLY. The former multi-quantity-first key
  -- measured 21.3% of productive listings against a 24.0% base rate — no
  -- association — and would become a hard filter at this pool size. See the
  -- header.
  -- ---------------------------------------------------------------------
  return query
  with latest as (
    select distinct on (q.ebay_item_id)
      q.ebay_item_id,
      q.pokemon_card_image_id,
      q.card_type,
      q.price_cents,
      q.observed_at
    from public.market_listing_qty_observations q
    where q.observed_at > now() - interval '14 days'
    order by q.ebay_item_id, q.observed_at desc
  )
  select l.ebay_item_id, l.pokemon_card_image_id, l.card_type, l.price_cents
  from latest l
  where l.observed_at < now() - interval '12 hours'
    and not exists (
      select 1
      from public.market_listing_qty_ended e
      where e.ebay_item_id = l.ebay_item_id
    )
  order by l.observed_at asc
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
  'of already-seeded listings (>= 12 h since last reading, not known-ended, '
  'oldest-reading-first) — a qty_delta needs a prior reading, so this tier is '
  'the only source of confidence-1.0 ground truth. The remainder is first-look '
  'newest-set -> hot-mover -> broad >= $3, excluding already-seeded listings. '
  'Unfilled slots spill between the two budgets. Liveness comes from getItem '
  '404/410 recorded in market_listing_qty_ended, NOT from BIN-crawl presence '
  '(20260930010000: the crawl cycle is longer than any usable window).';

-- Invariant #9: internal cron/worker-only definer function, not a client surface.
revoke execute on function public.market_observed_qty_poll_targets(int) from public, anon, authenticated;
grant  execute on function public.market_observed_qty_poll_targets(int) to service_role;
