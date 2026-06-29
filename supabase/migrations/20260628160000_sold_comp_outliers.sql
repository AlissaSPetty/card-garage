-- admin_sold_comp_outliers — sold comps whose price is implausibly far from the
-- card's TCGplayer market price. Ratio outside [0.25, 4.0] almost certainly
-- indicates a parse error, wrong-card match, or lot/graded slab slipping through.
--
-- Excludes rows with null TCGplayer price (no baseline to compare against) and
-- rows with null average_price_cents (no comp recorded yet).

create or replace view public.admin_sold_comp_outliers as
select
  msc.pokemon_card_image_id,
  pci.name                                                        as card_name,
  msc.card_type,
  coalesce(msc.source, 'legacy')                                  as source,
  msc.sample_size,
  msc.average_price_cents,
  pci.tcgplayer_price_cents,
  round(
    msc.average_price_cents::numeric / nullif(pci.tcgplayer_price_cents, 0), 2
  )                                                               as price_ratio,
  msc.updated_at
from public.market_sold_comps      msc
join public.pokemon_card_images    pci
  on pci.id = msc.pokemon_card_image_id
where
  msc.average_price_cents   is not null
  and pci.tcgplayer_price_cents is not null
  and pci.tcgplayer_price_cents  > 0
  and (
    msc.average_price_cents::numeric / pci.tcgplayer_price_cents < 0.25
    or
    msc.average_price_cents::numeric / pci.tcgplayer_price_cents > 4.0
  )
order by
  abs(msc.average_price_cents::numeric / pci.tcgplayer_price_cents - 1) desc;

grant select on public.admin_sold_comp_outliers to authenticated;
