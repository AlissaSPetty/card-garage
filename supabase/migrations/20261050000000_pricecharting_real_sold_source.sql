-- 20261050000000_pricecharting_real_sold_source.sql
--
-- Register 'pricecharting' as a REAL sold source, and make "this source
-- provides no sale count" representable.
--
-- Operator decision (2026-09-09): a PriceCharting value is transaction-derived
-- (an aggregate over eBay-sold + auction-house data), materially better than an
-- asking price, so it counts as real sold — it gets its own "PriceCharting"
-- badge in the honesty layer and IS eligible for deals and sold-threshold
-- alerts. That is the ONLY trust-model change here; the read-time plausibility
-- flag (soldCompFlagged / sold_comp_ratio_ok / admin_sold_comp_outliers) is
-- deliberately untouched — see the NOT-CHANGED note at the bottom.
--
-- ---------------------------------------------------------------------------
-- WHY sample_size BECOMES NULLABLE (the part that is not obvious)
-- ---------------------------------------------------------------------------
-- PriceCharting's API returns a current aggregate value ONLY: no sample size,
-- no sale count, no recency, no history (spike §4, confirmed live). We refuse
-- to fabricate a count, and the two encodings available on a NOT NULL column
-- both lie:
--   * 0  already means "we looked and there were NO sales" — a verified-empty
--        placeholder. It is a load-bearing claim read by
--        admin_sold_source_summary.empty_placeholders (20260914000000) and the
--        digest's empty_placeholder_count (20260915000000), and it is what the
--        worker's own isEmptyResult branch keys on, so a 0 here would both
--        corrupt those metrics AND make the worker refuse to store the price.
--   * 1  fabricates "one sale", which is the exact dishonesty
--        soldSampleCountLabel() and soldMetaDescriptionPhrase() exist to stop.
-- NULL is the honest third value: "the source provides no count". No existing
-- row is NULL, so this is additive — every current predicate keeps its meaning.
--
-- Consequence, handled below: a bare `sample_size > 0` evaluates to NULL (i.e.
-- false) for these rows, which would have SILENTLY excluded PriceCharting from
-- /deals and from sold-threshold alerts — the opposite of the operator
-- decision. Both gates are therefore restated as `is distinct from 0`, which is
-- byte-equivalent for every non-null value (the entire existing table) and
-- admits "count unknown". The predicate's INTENT was always "not a
-- verified-empty placeholder", not "has a countable sample".
--
-- Deliberately NOT touched: admin_sold_source_summary.empty_placeholders and
-- the digest's empty_placeholder_count both filter `sample_size = 0`, which
-- NULL correctly fails — an unknown count is not an empty result, and those
-- metrics keep meaning exactly what their comments say.

-- ----- 1. Canonical real-sold-source predicate ------------------------------
-- Full restate of 20261021000000's definition plus 'pricecharting'.
-- MUST stay in sync with REAL_SOLD_SOURCES in listing-admin/src/soldCompSource.ts
-- (same discipline as the finish tri-sync, invariant #4).

create or replace function public.is_real_sold_source(p_source text)
returns boolean
language sql
immutable
as $$
  -- Keep in sync with REAL_SOLD_SOURCES in listing-admin/src/soldCompSource.ts.
  select coalesce(
    p_source = any (array[
      'pokemonpricetracker',
      'pokemonpricetracker_history',
      'pricecharting',
      'observed',
      'finding_api',
      'marketplace_insights'
    ]),
    false
  );
$$;

comment on function public.is_real_sold_source(text) is
  'True when a market_sold_comps.source is a REAL sold source (PPT live/history, PriceCharting, observed, legacy real-sold APIs), not the browse_estimate asking-price estimate, legacy, or NULL. Mirrors REAL_SOLD_SOURCES in soldCompSource.ts. Gates market_deal_finder and due_sold_threshold_alerts() so asking prices are never shown/notified as sold.';

grant execute on function public.is_real_sold_source(text) to anon, authenticated, service_role;

-- ----- 2. sample_size: NULL = "source provides no count" ---------------------
-- The CHECK (sample_size >= 0) constraints stay: a NULL passes a CHECK, so the
-- non-negativity guarantee is unchanged for every value that HAS one.

alter table public.market_sold_comps
  alter column sample_size drop not null;

alter table public.market_sold_comp_snapshots
  alter column sample_size drop not null;

comment on column public.market_sold_comps.sample_size is
  'Number of sold listings averaged for average_price_cents. 0 = verified empty (we looked, there were no sales) — a load-bearing claim read by admin_sold_source_summary.empty_placeholders. NULL = the SOURCE provides no count (PriceCharting returns a bare aggregate); never fabricate a 1.';
comment on column public.market_sold_comp_snapshots.sample_size is
  'Sample size at ingest time. NULL = the source provides no count (PriceCharting); 0 = verified empty. See market_sold_comps.sample_size.';

-- ----- 3. market_deal_finder: admit an unknown-count real sold comp ---------
-- Byte-identical to 20261022000000's definition except the single
-- `s.sample_size > 0` -> `s.sample_size is distinct from 0` predicate.
-- `create or replace view` preserves the existing anon+authenticated grants.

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
  b.bin_cents                    as bin_price_cents,
  r.listing_url                  as bin_listing_url,
  r.ebay_item_id                 as bin_ebay_item_id,
  r.updated_at                   as bin_updated_at,
  s.average_price_cents          as sold_avg_cents,
  s.sample_size                  as sold_sample_size,
  s.source                       as sold_source,
  coalesce(s.last_checked_at, s.updated_at) as sold_checked_at,
  s.average_price_cents - b.bin_cents as savings_cents,
  round(
    (1 - (b.bin_cents::numeric / s.average_price_cents)) * 100
  )::int as discount_pct
from public.market_rss_cards r
join public.market_sold_comps s
  on s.pokemon_card_image_id = r.pokemon_card_image_id
 and s.card_type = r.card_type
join public.pokemon_card_images pci
  on pci.id = r.pokemon_card_image_id
cross join lateral (
  -- The price of the SPECIFIC listing bin_listing_url/bin_ebay_item_id point to,
  -- not the rolling average of every price ever seen for this card+finish. The
  -- price ring (appendUniquePriceRing, rss_market.ts) always stores the newest
  -- price LAST, and that newest price belongs to the currently-linked listing,
  -- so the last array element is the buyable price. Coalesce to the average is
  -- unreachable when average_price_cents is non-null (below) — defence in depth.
  select coalesce((r.price_cents_history ->> -1)::int, r.average_price_cents) as bin_cents
) b
where r.pokemon_card_image_id is not null
  and r.average_price_cents is not null
  and r.average_price_cents > 0
  and b.bin_cents is not null
  and b.bin_cents > 0
  and r.listing_url is not null
  and r.updated_at >= now() - public.deal_finder_max_bin_age()
  -- Confirmed-ended listings drop off immediately (qty poll 404/410 or a user
  -- "Mark sold"). No-op when r.ebay_item_id is null (nothing to match on).
  and not exists (
    select 1 from public.market_listing_qty_ended e
    where e.ebay_item_id = r.ebay_item_id
  )
  -- A sold comp with no observed sales is a placeholder, not a baseline.
  -- `is distinct from 0` (was `> 0`, 20261050000000): identical for every
  -- non-null value; additionally admits sample_size NULL, which means "the
  -- source provides no count" (PriceCharting), NOT "no sales were found".
  and s.sample_size is distinct from 0
  and s.average_price_cents is not null
  -- Real sold baseline only — never a browse_estimate asking value
  -- (20261021000000; mirrors REAL_SOLD_SOURCES in soldCompSource.ts).
  and public.is_real_sold_source(s.source)
  -- Freshness backstop: don't measure a deal against a months-old baseline.
  -- 30 d is deliberately looser than the 21-day display-staleness tier
  -- (soldStaleness) — a backstop, not that tier re-implemented. ~3 priced comps
  -- are >30 d (measured 2026-07-26), so this near-never shrinks /deals.
  and coalesce(s.last_checked_at, s.updated_at) >= now() - interval '30 days'
  -- Sub-$0.99 comps are bulk "pick-a-card" pricing, not a real baseline.
  and s.average_price_cents >= public.low_value_price_threshold_cents()
  -- Don't build a buy recommendation on a comp we'd flag as bad data elsewhere.
  and public.sold_comp_ratio_ok(s.average_price_cents, pci.tcgplayer_price_cents)
  -- The deal band, now on the LINKED listing's price (not the ring average) so
  -- the discount shown matches the listing "View on eBay" opens. Upper bound
  -- 0.80 = at least 20% under comp; lower bound 0.25 is a bad-data floor (a
  -- listing under a quarter of comp is nearly always damaged / a proxy-lot / a
  -- title mismatch).
  and (b.bin_cents::numeric / s.average_price_cents) between 0.25 and 0.80;

-- ----- 4. due_sold_threshold_alerts(): same admission ------------------------
-- Byte-identical to 20261026000000 except the same one predicate. The RETURNS
-- TABLE row type is UNCHANGED, so `create or replace function` is sufficient —
-- no drop, and the existing grants survive. `sample_size int` in the OUT list
-- was always nullable (a RETURNS TABLE column has no NOT NULL), so callers get
-- a JSON null; alert_email.ts's soldAverageClause() omits the "(N sales)"
-- clause entirely for a null count rather than printing "null sales".

create or replace function public.due_sold_threshold_alerts()
returns table (
  alert_id uuid,
  user_id uuid,
  pokemon_card_image_id uuid,
  card_type public.market_rss_card_type,
  alert_kind text,
  threshold_cents int,
  card_name text,
  average_price_cents int,
  sample_size int,
  source text
)
language sql
stable
as $$
  select
    a.id,
    a.user_id,
    a.pokemon_card_image_id,
    a.card_type,
    a.alert_kind,
    a.threshold_cents,
    c.name,
    msc.average_price_cents,
    msc.sample_size,
    msc.source
  from public.alert_subscriptions a
  join public.market_sold_comps msc
    on msc.pokemon_card_image_id = a.pokemon_card_image_id
   and msc.card_type = a.card_type
  join public.pokemon_card_images c
    on c.id = a.pokemon_card_image_id
  where msc.average_price_cents is not null
    -- `is distinct from 0` (was `> 0`, 20261050000000) — see the deal-finder
    -- note above: NULL means "no count from this source", not "no sales".
    and msc.sample_size is distinct from 0
    -- Only real sold sources — an asking-price estimate must never trigger a
    -- "sold" alert. Mirrors REAL_SOLD_SOURCES in soldCompSource.ts (20261021000000).
    and public.is_real_sold_source(msc.source)
    and (
      (a.alert_kind = 'sold_above' and msc.average_price_cents >= a.threshold_cents)
      or (a.alert_kind = 'sold_below' and msc.average_price_cents <= a.threshold_cents)
    )
    and (a.last_triggered_at is null or a.last_triggered_at < now() - interval '24 hours')
    and exists (
      select 1 from public.market_sold_comp_snapshots s
      where s.pokemon_card_image_id = a.pokemon_card_image_id
        and s.card_type = a.card_type
        and s.ingested_at > coalesce(a.last_triggered_at, a.created_at)
    );
$$;

grant execute on function public.due_sold_threshold_alerts() to service_role;

-- ----- 5. Deal-crawl selector + coverage view: same admission ----------------
-- market_comps_next_deal_cards() feeds the {"order":"deal"} BIN crawl and is a
-- deliberate SUPERSET of market_deal_finder's sold-side gate. Left on `> 0` it
-- would stop being a superset for exactly the rows section 3 just admitted: a
-- PriceCharting-comped card would never have its BIN refreshed, its listing
-- would age past deal_finder_max_bin_age(), and it could never appear as a deal
-- no matter what the view allows. admin_deal_coverage mirrors the selector's
-- eligibility by design and must move with it, or the metric stops describing
-- the universe the crawl is responsible for.
--
-- Both are byte-identical to 20261007000000 apart from that one predicate.

create or replace function public.market_comps_next_deal_cards(p_limit int)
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
  with eligible as (
    -- Card-level: has ANY priced, non-placeholder sold comp. No pokemon_card_
    -- images join — sold_comp_ratio_ok is dropped (the view re-applies it) so
    -- tcgplayer_price_cents is not needed here.
    select distinct pokemon_card_image_id as card_id
    from public.market_sold_comps
    where sample_size is distinct from 0
      and average_price_cents is not null
      and average_price_cents >= public.low_value_price_threshold_cents()
  ),
  top_stale as (
    -- Stalest BIN first over the eligible set, minus low-value-excluded cards.
    -- Dueness (next_active_refresh_at) is deliberately ignored — see
    -- 20261005000000. LIMIT applied here so the pci join below is ~20 rows.
    select e.card_id, r.last_active_ingest_at
    from eligible e
    join public.pokemon_card_market_refresh r
      on r.pokemon_card_image_id = e.card_id
    where r.low_value_excluded_at is null
    order by r.last_active_ingest_at asc nulls first, e.card_id asc
    limit greatest(1, least(coalesce(p_limit, 1), 100))
  )
  select
    p.id,
    p.name,
    p.card_set,
    p.card_number,
    coalesce(t.last_active_ingest_at, 'epoch'::timestamptz) as sort_ts
  from top_stale t
  join public.pokemon_card_images p on p.id = t.card_id
  order by t.last_active_ingest_at asc nulls first, t.card_id asc;
$$;

comment on function public.market_comps_next_deal_cards(int) is
  'Deal-priority BIN crawl selector: cards with a priced, non-placeholder sold '
  'comp (sample_size is distinct from 0 — NULL means the source publishes no '
  'count, not that the comp is empty; >= low_value_price_threshold_cents()) '
  'that are not low-value-excluded, ordered stalest-BIN-first, ignoring '
  'next_active_refresh_at dueness. A deliberate SUPERSET of market_deal_finder''s '
  'sold-side gate (sold_comp_ratio_ok dropped — it is a render-time gate the '
  'view re-applies, and it refused zero rows while costing 3.3 s of pci lookups). '
  'Backs market-comps-ingest {"order":"deal"}. Perf rewrite — see 20261007000000.';

revoke execute on function public.market_comps_next_deal_cards(int)
  from public, anon, authenticated;
grant execute on function public.market_comps_next_deal_cards(int) to service_role;

create or replace view public.admin_deal_coverage
with (security_invoker = true) as
select
  count(*)                                        as eligible_cards,
  count(*) filter (where bin_fresh)               as bin_fresh_cards,
  round(100.0 * count(*) filter (where bin_fresh)
        / nullif(count(*), 0), 1)                 as coverage_pct
from (
  select
    e.card_id,
    exists (
      select 1
        from public.market_rss_cards r2
       where r2.pokemon_card_image_id = e.card_id
         and r2.updated_at >= now() - public.deal_finder_max_bin_age()
    ) as bin_fresh
  from (
    -- Mirrors market_comps_next_deal_cards' eligibility (20261007000000).
    -- Keep the two in sync. A deliberate superset of market_deal_finder
    -- (sold_comp_ratio_ok applied at render, not here).
    select distinct s.pokemon_card_image_id as card_id
      from public.market_sold_comps s
      join public.pokemon_card_market_refresh r
        on r.pokemon_card_image_id = s.pokemon_card_image_id
     where s.sample_size is distinct from 0
       and s.average_price_cents is not null
       and s.average_price_cents >= public.low_value_price_threshold_cents()
       and r.low_value_excluded_at is null
  ) e
) t
where (select public.is_operator());

-- ---------------------------------------------------------------------------
-- DELIBERATELY NOT CHANGED
-- ---------------------------------------------------------------------------
-- sold_comp_ratio_ok() / admin_sold_comp_outliers / the frontend
-- soldCompFlagged(): PriceCharting bypasses the WRITE guard (its whole value is
-- that it diverges from TCGplayer on vintage — Shining Charizard raw $1,368 vs
-- TCG $6,166), but the READ-time plausibility flag is a different mechanism
-- with a different job: it tells a reader "this number is far from TCGplayer,
-- under review", which for those cards is TRUE. Flagged values are dimmed, not
-- hidden. Un-flagging them would be a display-trust decision this migration has
-- no mandate for; note that the same ratio gate lives in market_deal_finder
-- above, so a PriceCharting comp far from TCG will not surface as a deal.
-- Raise that with the operator as a follow-on if the tail matters.
--
-- consume_ppt_call()'s ppt_api_budget: untouched. PriceCharting has its own
-- counter (20261049000000).
