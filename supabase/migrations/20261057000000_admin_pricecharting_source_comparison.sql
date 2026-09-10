-- 20261057000000_admin_pricecharting_source_comparison.sql
--
-- Operator surface: cross-source price agreement between PPT and PriceCharting.
--
-- When both sources have written a comp for the same card+finish, comparing them
-- is an independent confidence signal:
--   * Agreement (ratio 0.5–2.0) strengthens trust in both values.
--   * Divergence (outside that band) flags the card for a closer look — either
--     the PriceCharting match is wrong or one source has stale/thin data.
--
-- The [0.5, 2.0] band is deliberate and WIDE. PC and PPT measure slightly
-- different universes (PriceCharting = sold-derived aggregate across all
-- sales + auction houses; PPT = recent eBay-weighted average), so a 2x spread
-- is expected on thin vintage markets and is NOT itself a data quality concern.
-- Outside 2x either direction warrants a look.
--
-- NO digest metric for now — coverage is young and the view is queryable
-- directly. Add a metric once the population grows enough to make a threshold
-- meaningful.
--
-- Invariant #8: operator-only USING (select public.is_operator()).
-- Invariant #9: SECURITY INVOKER view, no SECURITY DEFINER function, no revoke
--               needed.

create or replace view public.admin_pricecharting_source_comparison as
select
  pci.id                                                                        as card_id,
  pci.name                                                                      as card_name,
  pci.card_set,
  pci.card_number,
  pci.tcgplayer_price_cents                                                     as tcg_cents,
  ppt.card_type                                                                 as finish,
  ppt.average_price_cents                                                       as ppt_cents,
  pc.average_price_cents                                                        as pc_cents,
  -- ratio: pc / ppt. >1 = PC higher, <1 = PC lower. NULL when ppt is zero.
  round(
    pc.average_price_cents::numeric / nullif(ppt.average_price_cents, 0),
    2
  )                                                                             as pc_ppt_ratio,
  -- Flag when the ratio is outside [0.5, 2.0] — meaningful divergence worth a look.
  (
    pc.average_price_cents::numeric / nullif(ppt.average_price_cents, 0)
  ) not between 0.5 and 2.0                                                    as divergent,
  ppt.updated_at                                                                as ppt_updated_at,
  pc.updated_at                                                                 as pc_updated_at,
  map.console_name,
  map.low_confidence,
  map.console_name_mismatch,
  map.card_number_mismatch
from public.pokemon_card_images pci
join public.market_sold_comps ppt
  on  ppt.pokemon_card_image_id = pci.id
  and ppt.source = 'pokemonpricetracker'
join public.market_sold_comps pc
  on  pc.pokemon_card_image_id = pci.id
  and pc.source = 'pricecharting'
  and pc.card_type = ppt.card_type
left join public.pokemon_card_pricecharting_id map
  on  map.pokemon_card_image_id = pci.id
where ppt.average_price_cents is not null
  and pc.average_price_cents  is not null
order by
  -- Divergent rows first, then by absolute dollar difference.
  divergent desc nulls last,
  abs(pc.average_price_cents - ppt.average_price_cents) desc;

comment on view public.admin_pricecharting_source_comparison is
  'Operator surface: cards where both PPT and PriceCharting have written a sold comp. Agreement (ratio 0.5–2.0) is expected and healthy; outside that band warrants a look at the PriceCharting mapping or PPT coverage.';

-- Invariant #8: operator-only.
drop policy if exists pricecharting_source_comparison_operator
  on public.admin_pricecharting_source_comparison;

alter view public.admin_pricecharting_source_comparison owner to postgres;

create policy pricecharting_source_comparison_operator
  on public.admin_pricecharting_source_comparison
  for select
  using ((select public.is_operator()));

grant select on public.admin_pricecharting_source_comparison to authenticated;
