-- Performance fix: pokemon_card_images_with_market_activity carried a
-- `left join lateral` against market_rss_cards to compute
-- card_max_abs_price_delta_cents / card_price_delta_sign (the *live* eBay
-- delta) since 20260330220000. Nothing has ever consumed those two columns —
-- every real reader (grid, Hot 24, card detail, sealed browse, finalize)
-- uses the materialized tcgplayer_card_max_abs_price_delta_cents /
-- tcgplayer_card_price_delta_sign columns instead (added 20260601100000).
--
-- Because it's a LATERAL join keyed by a correlated subquery (order by ...
-- limit 1), not a plain equi-join on a unique key, Postgres's left-join
-- elimination can't drop it even though its output is unused — the
-- correlated subquery runs once per row the view produces, on every query.
-- This is paid in full on every catalog grid fetch (pokemonDashboardGridFetch.ts),
-- which uses `count: "exact"` and therefore must evaluate the entire
-- filtered row set (not just the returned page) to produce the total, and
-- on every card-detail load (CardDetailPage.tsx's loadCard + the set-value-
-- rank query), though at much smaller scale there.
--
-- Removing the join and the two dead columns is a pure win: no consumer
-- loses data, and every view read gets cheaper, worst-case scaling with the
-- number of filtered rows.

drop view if exists public.pokemon_card_images_with_market_activity;

create view public.pokemon_card_images_with_market_activity
with (security_invoker = true) as
select
  p.id,
  p.tcgplayer_product_id,
  p.tcgplayer_price_cents,
  p.tcgplayer_prices_by_finish,
  p.name,
  p.image_url,
  p.holo_image_url,
  p.reverse_holo_image_url,
  p.series,
  p.card_set,
  p.details,
  p.rarity,
  p.evolves_from,
  p.artist,
  p.card_number,
  p.set_release_date,
  p.created_at,
  p.updated_at,
  p.last_market_comp_at,
  p.last_sold_comp_at,
  p.tcgplayer_card_max_abs_price_delta_cents,
  p.tcgplayer_card_price_delta_sign,
  p.tcgplayer_delta_normal_cents,
  p.tcgplayer_delta_holo_cents,
  p.tcgplayer_delta_reverse_holo_cents,
  nullif(
    regexp_replace(
      split_part(btrim(coalesce(p.card_number, '')), '/', 1),
      '[^0-9]',
      '',
      'g'
    ),
    ''
  )::bigint as card_number_sort_primary,
  nullif(
    regexp_replace(
      split_part(btrim(coalesce(p.card_number, '')), '/', 2),
      '[^0-9]',
      '',
      'g'
    ),
    ''
  )::bigint as card_number_sort_secondary
from public.pokemon_card_images p;

comment on view public.pokemon_card_images_with_market_activity is
  'pokemon_card_images + materialized market/delta columns + card_number sort keys. No joins — the live eBay-delta lateral join (card_max_abs_price_delta_cents/card_price_delta_sign, unused by any reader) was removed 2026-07-30 after it was found to run its correlated subquery on every row of every query through this view, including the count(*) pass behind every catalog grid page fetch.';

grant select on public.pokemon_card_images_with_market_activity to authenticated;
