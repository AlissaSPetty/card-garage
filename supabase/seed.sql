-- ---------------------------------------------------------------------------
-- Dev seed — loaded automatically AFTER all migrations by `supabase db reset`
-- (config.toml: [db.seed] enabled = true, sql_paths = ["./seed.sql"]).
--
-- PURPOSE (GitHub issue #49)
-- Populate a fresh LOCAL database with a small, obviously-fake, recognizable
-- slice of product data so a developer can VISUALLY CONFIRM that `supabase db
-- reset` actually ran and re-seeded. Every row is tagged "DEV SEED" in its
-- name/set so it can never be mistaken for real catalog data, and the final
-- `raise notice` prints a one-line marker in the reset output.
--
-- This is DEV-ONLY convenience data. It writes only to product/market tables
-- (never auth.users, billing, or user collections) so it is safe to load into
-- any local stack and cannot leak into production — seeds run on `db reset`
-- against the LOCAL db, never on `db push`.
--
-- SAFETY / IDEMPOTENCY
-- The seed uses fixed UUIDs and a reserved tcgplayer_product_id range
-- (999_000_00x). It first DELETEs those catalog rows; every child table
-- (market_sold_comps, market_rss_cards, pokemon_card_market_refresh) is
-- ON DELETE CASCADE off pokemon_card_images, so the delete cleans up prior
-- seed rows and the insert re-creates them — safe to run more than once.
--
-- WHAT IT DEMONSTRATES (see docs/CLAUDE.md "Where to Start")
--   * Catalog grid          — 4 singles + 1 sealed product in the Scarlet &
--                             Violet ("SV", a real main-tier series group).
--   * Sold comps + trust     — real-sold sources (observed / pokemonpricetracker
--                             / pricecharting) so tiles show "Sold"/"Est." badges.
--   * Deals page (/deals)    — 3 cards + the sealed box priced inside the
--                             [0.25, 0.80] BIN/comp band via market_deal_finder.
--   * Low-value exclusion     — a sub-$0.99 card flagged in the refresh table.
-- ---------------------------------------------------------------------------

begin;

-- 1. Clean any prior DEV SEED rows (cascades to comps / BIN / refresh state).
delete from public.pokemon_card_images
where tcgplayer_product_id between 999000001 and 999000099;

-- 2. Catalog cards. card_set/name carry the DEV SEED tag so they're unmistakable.
--    Singles carry a non-blank card_number; the sealed product's card_number is
--    blank and its rarity null so public.sealed_product_excluded() keeps it as a
--    real sealed product (pokemon_sealed_products_browse). series 'SV' maps to the
--    main-tier "Scarlet & Violet" group already seeded by 20260929000000.
insert into public.pokemon_card_images (
  id, tcgplayer_product_id, name, card_set, series, card_number, rarity,
  set_release_date, tcgplayer_price_cents, tcgplayer_prices_by_finish,
  tcgplayer_delta_holo_cents, tcgplayer_delta_normal_cents,
  tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign
) values
  -- Charizard: Holo, a mover (+$20), and a deal.
  ('a0000000-0000-4000-8000-000000000001', 999000001,
   'DEV SEED Charizard ex', 'DEV SEED — Scarlet & Violet', 'SV', '006/198', 'Double Rare',
   '2024-05-03', 12000,
   '{"Holofoil":{"subtype":"Holofoil","market_cents":12000,"low_cents":10500,"high_cents":18000,"direct_cents":12500}}'::jsonb,
   2000, null, 2000, 1),

  -- Pikachu: Normal, a faller (-$5), and a deal.
  ('a0000000-0000-4000-8000-000000000002', 999000002,
   'DEV SEED Pikachu', 'DEV SEED — Scarlet & Violet', 'SV', '025/198', 'Common',
   '2024-05-03', 4500,
   '{"Normal":{"subtype":"Normal","market_cents":4500,"low_cents":3900,"high_cents":6000,"direct_cents":4600}}'::jsonb,
   null, -500, 500, -1),

  -- Mewtwo: Reverse Holo, comp from PriceCharting (NULL sample_size), and a deal.
  ('a0000000-0000-4000-8000-000000000003', 999000003,
   'DEV SEED Mewtwo', 'DEV SEED — Scarlet & Violet', 'SV', '150/198', 'Rare',
   '2024-05-03', 800,
   '{"Reverse Holofoil":{"subtype":"Reverse Holofoil","market_cents":800,"low_cents":650,"high_cents":1500,"direct_cents":820}}'::jsonb,
   null, null, null, null),

  -- Bidoof: sub-$0.99 low-value single — renders on the grid, no deal.
  ('a0000000-0000-4000-8000-000000000004', 999000004,
   'DEV SEED Bidoof', 'DEV SEED — Scarlet & Violet', 'SV', '111/198', 'Common',
   '2024-05-03', 50,
   '{"Normal":{"subtype":"Normal","market_cents":50,"low_cents":40,"high_cents":120,"direct_cents":55}}'::jsonb,
   null, null, null, null),

  -- Sealed booster box: blank card_number + null rarity => a sealed product.
  ('a0000000-0000-4000-8000-000000000005', 999000005,
   'DEV SEED Scarlet & Violet Booster Box', 'DEV SEED — Scarlet & Violet', 'SV', '', null,
   '2024-05-03', 12000,
   '{"Normal":{"subtype":"Normal","market_cents":12000,"low_cents":11000,"high_cents":15000,"direct_cents":12200}}'::jsonb,
   null, null, null, null);

-- 3. Sold comps — one per card, keyed (pokemon_card_image_id, card_type). Only
--    "real sold" sources (observed / pokemonpricetracker / pricecharting) pass
--    public.is_real_sold_source(), which market_deal_finder requires. card_type
--    matches the finish each card is priced on. Bidoof gets none (low-value).
insert into public.market_sold_comps (
  pokemon_card_image_id, card_type, rss_title, card_name, card_set, card_number,
  average_price_cents, sample_size, min_price_cents, max_price_cents,
  most_recent_sold_price_cents, most_recent_sold_end_at,
  source, source_confidence, last_checked_at
) values
  ('a0000000-0000-4000-8000-000000000001', 'Holo',
   'DEV SEED Charizard ex 006/198 sold', 'DEV SEED Charizard ex', 'DEV SEED — Scarlet & Violet', '006/198',
   10000, 8, 8500, 11500, 9800, now() - interval '2 days',
   'observed', 0.980, now() - interval '1 day'),

  ('a0000000-0000-4000-8000-000000000002', 'Normal',
   'DEV SEED Pikachu 025/198 sold', 'DEV SEED Pikachu', 'DEV SEED — Scarlet & Violet', '025/198',
   4200, 15, 3600, 4900, 4100, now() - interval '3 days',
   'pokemonpricetracker', 0.900, now() - interval '1 day'),

  ('a0000000-0000-4000-8000-000000000003', 'Reverse Holo',
   'DEV SEED Mewtwo 150/198 sold', 'DEV SEED Mewtwo', 'DEV SEED — Scarlet & Violet', '150/198',
   750, null, null, null, null, null,
   'pricecharting', null, now() - interval '2 days'),

  ('a0000000-0000-4000-8000-000000000005', 'Normal',
   'DEV SEED Scarlet & Violet Booster Box sold', 'DEV SEED Scarlet & Violet Booster Box', 'DEV SEED — Scarlet & Violet', '',
   12000, 4, 11000, 13000, 11800, now() - interval '4 days',
   'observed', 0.980, now() - interval '1 day');

-- 4. Active BIN listings — the currently-linked listing's price is the LAST
--    element of price_cents_history (market_deal_finder reads `->> -1`). Each
--    priced so bin/sold lands in [0.25, 0.80] => shows on /deals. updated_at
--    stays now() so it's inside deal_finder_max_bin_age() (14d). card_type
--    matches the matching sold comp.
insert into public.market_rss_cards (
  pokemon_card_image_id, card_set, rss_title, card_name, card_number, card_type,
  average_price_cents, previous_average_price_cents, price_cents_history,
  listing_url, ebay_item_id, listing_condition, quantity,
  last_ingest_at, updated_at
) values
  -- 6500 / 10000 = 0.65 => 35% under comp
  ('a0000000-0000-4000-8000-000000000001', 'DEV SEED — Scarlet & Violet',
   'DEV SEED Charizard ex 006/198 NM BIN', 'DEV SEED Charizard ex', '006/198', 'Holo',
   6500, 6800, '[7200, 6800, 6500]'::jsonb,
   'https://www.ebay.com/itm/DEVSEED0001', 'DEVSEED0001', 'Ungraded', 1,
   now(), now()),

  -- 3000 / 4200 = 0.71 => 29% under comp
  ('a0000000-0000-4000-8000-000000000002', 'DEV SEED — Scarlet & Violet',
   'DEV SEED Pikachu 025/198 LP BIN', 'DEV SEED Pikachu', '025/198', 'Normal',
   3000, 3100, '[3200, 3000]'::jsonb,
   'https://www.ebay.com/itm/DEVSEED0002', 'DEVSEED0002', 'Used', 1,
   now(), now()),

  -- 500 / 750 = 0.67 (PriceCharting comp; exempt from the TCG ratio gate)
  ('a0000000-0000-4000-8000-000000000003', 'DEV SEED — Scarlet & Violet',
   'DEV SEED Mewtwo 150/198 BIN', 'DEV SEED Mewtwo', '150/198', 'Reverse Holo',
   500, 520, '[560, 500]'::jsonb,
   'https://www.ebay.com/itm/DEVSEED0003', 'DEVSEED0003', null, 1,
   now(), now()),

  -- 8000 / 12000 = 0.67 => 33% under comp (sealed deal)
  ('a0000000-0000-4000-8000-000000000005', 'DEV SEED — Scarlet & Violet',
   'DEV SEED Scarlet & Violet Booster Box sealed BIN', 'DEV SEED Scarlet & Violet Booster Box', '', 'Normal',
   8000, 8200, '[8500, 8000]'::jsonb,
   'https://www.ebay.com/itm/DEVSEED0005', 'DEVSEED0005', 'New', 1,
   now(), now());

-- 5. Refresh/crawl state — one row per card. Bidoof carries the low-value flag
--    to exercise that path (public.low_value_price_threshold_cents() = 99).
--    NOTE: an AFTER INSERT trigger on pokemon_card_images
--    (trg_pokemon_card_market_refresh_new) already created a default refresh row
--    for each card above, so this is an UPSERT that fills in the demo values.
insert into public.pokemon_card_market_refresh (
  pokemon_card_image_id, refresh_tier, next_active_refresh_at, next_sold_refresh_at,
  last_active_ingest_at, last_sold_ingest_at, low_value_excluded_at, low_value_excluded_price_cents
) values
  ('a0000000-0000-4000-8000-000000000001', 'hot',    now() + interval '12 hours', now() + interval '12 hours', now(), now(), null, null),
  ('a0000000-0000-4000-8000-000000000002', 'normal', now() + interval '1 day',    now() + interval '1 day',    now(), now(), null, null),
  ('a0000000-0000-4000-8000-000000000003', 'normal', now() + interval '1 day',    now() + interval '1 day',    now(), now(), null, null),
  ('a0000000-0000-4000-8000-000000000004', 'cold',   now() + interval '365 days', now() + interval '365 days', now(), now(), now(), 50),
  ('a0000000-0000-4000-8000-000000000005', 'normal', now() + interval '1 day',    now() + interval '1 day',    now(), now(), null, null)
on conflict (pokemon_card_image_id) do update set
  refresh_tier                   = excluded.refresh_tier,
  next_active_refresh_at         = excluded.next_active_refresh_at,
  next_sold_refresh_at           = excluded.next_sold_refresh_at,
  last_active_ingest_at          = excluded.last_active_ingest_at,
  last_sold_ingest_at            = excluded.last_sold_ingest_at,
  low_value_excluded_at          = excluded.low_value_excluded_at,
  low_value_excluded_price_cents = excluded.low_value_excluded_price_cents;

-- 6. Repopulate the series/set summary tables from pokemon_card_images so the
--    Series/Set dropdowns and the newest-group default grid view include the
--    seed cards (they read pokemon_series_summary / pokemon_card_set_summary,
--    not the base table). Safe: it rebuilds both tables from scratch.
select public.refresh_pokemon_series_summary();

commit;

do $$
begin
  raise notice '[DEV SEED] card-garage seed.sql applied: 5 DEV SEED catalog rows (4 singles + 1 sealed), 4 sold comps, 4 BIN listings. supabase db reset re-seeded successfully.';
end $$;
