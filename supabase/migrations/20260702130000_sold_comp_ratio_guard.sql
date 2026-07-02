-- ---------------------------------------------------------------------------
-- Outlier servability guard (DATA_STRUCTURE_PLAN item 1)
-- ---------------------------------------------------------------------------
-- admin_sold_comp_outliers (20260628160000) detects sold comps outside
-- 25%–400% of the card's TCGplayer market price, but only the operator panel
-- saw the flag — the identical value still rendered unmarked on the grid and
-- card detail page. This migration extracts the ratio bounds into one shared
-- immutable function so every consumer (the admin view, the data-health
-- digest, and — mirrored in TypeScript — the frontend dim/tooltip) works from
-- a single definition.
--
-- No new writer to market_sold_comps (invariant #1): the flag is computed at
-- read time from the two live prices, so it can never go stale.
--
-- Frontend mirror: listing-admin/src/soldCompSource.ts soldCompFlagged() must
-- stay in sync with this function (same pattern as the finish tri-sync,
-- invariant #4). The frontend computes client-side because sold values arrive
-- over Realtime table events, which bypass any server-side view.

create or replace function public.sold_comp_ratio_ok(
  p_avg_cents integer,
  p_tcg_cents integer
)
returns boolean
language sql
immutable
as $$
  select case
    -- No comp or no baseline → nothing to judge; not flagged.
    when p_avg_cents is null or p_tcg_cents is null or p_tcg_cents <= 0
      then true
    else (p_avg_cents::numeric / p_tcg_cents) between 0.25 and 4.0
  end;
$$;

comment on function public.sold_comp_ratio_ok(integer, integer) is
  'True when a sold comp is within plausible range ([0.25, 4.0] ratio) of the '
  'card-level TCGplayer market price, or when either baseline is missing. '
  'Single definition shared by admin_sold_comp_outliers and (mirrored) by '
  'listing-admin/src/soldCompSource.ts soldCompFlagged().';

-- Recreate the outlier view on the shared function. Body otherwise matches
-- 20260702120000 (including the operator predicate, invariant #8); columns
-- unchanged.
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
  and not public.sold_comp_ratio_ok(msc.average_price_cents, pci.tcgplayer_price_cents)
  and (select public.is_operator())
order by
  abs(msc.average_price_cents::numeric / pci.tcgplayer_price_cents - 1) desc;
