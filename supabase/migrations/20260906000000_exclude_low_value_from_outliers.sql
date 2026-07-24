-- ---------------------------------------------------------------------------
-- Exclude low-value (< $0.99 TCGplayer baseline) cards from the Sold Comp
-- Outliers view (Ingest Health page) and its digest count.
--
-- 20260905000000 introduced the low-value exclusion for active fetching (a
-- sub-$0.99 card gets one baseline fetch, then is excluded from further
-- automatic enqueue/crawl), but never touched admin_sold_comp_outliers — that
-- view's only price guard was `tcgplayer_price_cents > 0`, so any sub-$1 card
-- with a stored sold comp outside the 0.25x-4.0x plausibility band still
-- surfaces on the Ingest Health page. These are exactly the bulk "pick-a-card"
-- cards the low-value exclusion already treats as untrustworthy noise — they
-- shouldn't need manual review at all.
--
-- Full restate of the view from 20260721000000; only the added
-- `baseline_cents >= 99` predicate is new (mirrors low_value_guard.ts's
-- LOW_VALUE_PRICE_THRESHOLD_CENTS — keep the two in sync). This also shrinks
-- the digest's outlier_count for free, since it counts rows from this view.
-- ---------------------------------------------------------------------------

create or replace view public.admin_sold_comp_outliers as
with candidate as (
  select
    msc.pokemon_card_image_id,
    pci.name                        as card_name,
    msc.card_type,
    coalesce(msc.source, 'legacy')  as source,
    msc.sample_size,
    msc.average_price_cents,
    msc.updated_at,
    pci.tcgplayer_price_cents       as card_level_cents,
    pci.tcgplayer_prices_by_finish  as by_finish,
    case msc.card_type::text
      when 'Holo'         then 'Holofoil'
      when 'Reverse Holo' then 'Reverse Holofoil'
      else msc.card_type::text
    end                             as finish_key
  from public.market_sold_comps      msc
  join public.pokemon_card_images    pci
    on pci.id = msc.pokemon_card_image_id
  where msc.average_price_cents   is not null
    and pci.tcgplayer_price_cents is not null
    and pci.tcgplayer_price_cents  > 0
),
resolved as (
  select c.*,
         coalesce(matched.cents, closest.cents, c.card_level_cents) as baseline_cents,
         coalesce(matched.finish, closest.finish, 'card_level')     as baseline_finish
  from candidate c
  -- Exact finish match in the by-finish JSON.
  left join lateral (
    select (c.by_finish -> c.finish_key ->> 'market_cents')::int as cents,
           c.finish_key                                          as finish
     where (c.by_finish -> c.finish_key ->> 'market_cents')::int > 0
  ) matched on true
  -- No exact key (vintage label fallback): most plausible available finish —
  -- flags only comps implausible against every price the card actually has.
  left join lateral (
    select e.key                            as finish,
           (e.value ->> 'market_cents')::int as cents
      from jsonb_each(coalesce(c.by_finish, '{}'::jsonb)) e
     where (e.value ->> 'market_cents')::int > 0
     order by abs(ln(greatest(c.average_price_cents, 1)::numeric
                     / (e.value ->> 'market_cents')::numeric))
     limit 1
  ) closest on true
)
select
  r.pokemon_card_image_id,
  r.card_name,
  r.card_type,
  r.source,
  r.sample_size,
  r.average_price_cents,
  r.baseline_cents                as tcgplayer_price_cents,
  round(
    r.average_price_cents::numeric / nullif(r.baseline_cents, 0), 2
  )                               as price_ratio,
  r.updated_at,
  r.baseline_finish,
  rev.verdict                     as review_verdict
from resolved r
left join public.sold_comp_reviews rev
  on rev.pokemon_card_image_id = r.pokemon_card_image_id
 and rev.card_type = r.card_type
 and rev.reviewed_average_price_cents = r.average_price_cents
where not public.sold_comp_ratio_ok(r.average_price_cents, r.baseline_cents)
  -- Low-value exclusion (20260906000000): a sub-$0.99 baseline is bulk
  -- "pick-a-card" pricing, not a real ratio anomaly — matches
  -- LOW_VALUE_PRICE_THRESHOLD_CENTS in _shared/listing/low_value_guard.ts.
  and r.baseline_cents >= 99
  and (select public.is_operator())
order by
  abs(r.average_price_cents::numeric / nullif(r.baseline_cents, 0) - 1) desc;
