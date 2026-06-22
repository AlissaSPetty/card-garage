-- Exclude sealed products (booster packs, boxes, bundles) from hot movers.
-- Individual cards always have a card_number; sealed products have card_number IS NULL.
-- The limit stays at 24 so the widget always shows 24 single cards.
create or replace function public.finalize_listing_catalog_generation_bump()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_generation bigint;
begin
  -- Refresh materialized delta columns first so hot_movers reflects the
  -- prices written by the ingest that just completed (not the prior run).
  perform public.refresh_tcgplayer_price_deltas();

  lock table public.listing_catalog_meta in row exclusive mode;
  lock table public.dashboard_hot_movers in row exclusive mode;

  delete from public.dashboard_hot_movers;
  insert into public.dashboard_hot_movers (
    pokemon_card_image_id,
    rank,
    tcgplayer_card_max_abs_price_delta_cents,
    tcgplayer_card_price_delta_sign,
    updated_at
  )
  select
    v.id,
    row_number() over (
      order by
        v.tcgplayer_card_max_abs_price_delta_cents desc nulls last,
        v.name asc,
        v.id asc
    ) as rank,
    v.tcgplayer_card_max_abs_price_delta_cents,
    coalesce(v.tcgplayer_card_price_delta_sign, 0),
    now()
  from public.pokemon_card_images_with_market_activity v
  where v.tcgplayer_card_max_abs_price_delta_cents is not null
    and v.card_number is not null
  limit 24;

  update public.listing_catalog_meta
  set
    tcgcsv_catalog_generation = tcgcsv_catalog_generation + 1,
    tcgcsv_ingest_running = false,
    updated_at = now()
  where id = true
  returning tcgcsv_catalog_generation into v_new_generation;

  return v_new_generation;
end;
$$;
