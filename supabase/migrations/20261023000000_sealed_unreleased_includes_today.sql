-- Sealed grid: treat rolling-placeholder dates (== current_date) as unreleased
-- so they sort to the END of the release sorts, not the top.
--
-- ROOT CAUSE. The sealed grid defaults to release_new (set_release_date DESC),
-- with is_unreleased as the leading sort key (20260924000000) so genuinely
-- unreleased products land at the end instead of the top. But the nightly
-- catalog ingest writes set_release_date from tcgcsv's group.publishedOn, and
-- for the catch-all "Miscellaneous Cards & Products" group (plus some promo
-- sealed items) that value is a ROLLING PLACEHOLDER equal to current_date, not
-- a real publish date. Measured on prod: 598 of ~2,550 sealed rows carry
-- set_release_date = current_date, 574 of them "Miscellaneous Cards & Products".
--
-- With the old predicate `set_release_date > current_date`, those placeholder
-- rows are is_unreleased = FALSE, so on release_new (newest-first) they sort to
-- the very TOP of the grid — undated junk ahead of everything actually
-- purchasable. This is the "products without a date show first" complaint.
--
-- THE FIX. Change the is_unreleased predicate from `>` to `>=`, so a row dated
-- exactly current_date joins the unreleased group. The frontend orders sealed by
-- `is_unreleased asc nullslast, set_release_date desc nullslast, name asc,
-- id asc` (pokemonDashboardGridFetch.ts) — that ordering is unchanged; only the
-- view's is_unreleased predicate changes, which moves today/placeholder-dated
-- rows from the front of the grid to the back.
--
-- ACCEPTED TRADE-OFF. A product genuinely releasing TODAY also flips to
-- is_unreleased = TRUE and sorts to the end for that one day; it self-heals the
-- next day when current_date advances past its release date. Given that the
-- overwhelming majority of current_date rows are the rolling-placeholder
-- catch-all, sinking a real same-day release for a single day is the correct
-- trade against surfacing hundreds of undated rows at the top every day.
--
-- STANDING INVARIANT (see 20260924000000's header and 20261003020000's): the
-- column list is written out IN FULL, never `pci.*`. `create or replace view`
-- matches the stored view's columns by name AND position, and `pci.*` expands in
-- the table's PHYSICAL column order, which differs between prod and a database
-- built by replaying these migrations — reverting to `pci.*` broke `db reset`,
-- shadow-DB builds, and the schema-drift check once already. This migration
-- reproduces 20261003020000's SELECT byte-for-byte, changing ONLY the
-- is_unreleased expression's `>` to `>=`. It does NOT touch
-- public.sealed_product_excluded (or any other function) — only the view.
--
-- `create or replace` (not drop/create): the column list, order, grants and
-- dependents are all unchanged, so replace is sufficient and preserves them.

create or replace view public.pokemon_sealed_products_browse
with (security_invoker = true) as
select
  pci.id,
  pci.name,
  pci.image_url,
  pci.holo_image_url,
  pci.reverse_holo_image_url,
  pci.card_set,
  pci.details,
  pci.rarity,
  pci.evolves_from,
  pci.artist,
  pci.card_number,
  pci.created_at,
  pci.updated_at,
  pci.series,
  pci.set_release_date,
  pci.tcgplayer_product_id,
  pci.tcgplayer_price_cents,
  pci.tcgplayer_prices_by_finish,
  pci.tcgplayer_delta_normal_cents,
  pci.tcgplayer_delta_holo_cents,
  pci.tcgplayer_delta_reverse_holo_cents,
  pci.tcgplayer_card_max_abs_price_delta_cents,
  pci.tcgplayer_card_price_delta_sign,
  pci.last_sold_comp_at,
  pci.last_market_comp_at,
  pci.retail_price_cents,
  public.sealed_product_category(pci.name) as category,
  (pci.set_release_date >= current_date) as is_unreleased
from public.pokemon_card_images pci
where (pci.card_number is null or trim(pci.card_number) = '')
  and not public.sealed_product_excluded(pci.name, pci.rarity);

comment on view public.pokemon_sealed_products_browse is
  'Paginated sealed-product browse source for the sealed dashboard grid. Unlike dashboard_hot_sealed_movers(_by_category), not capped at 25 rows. Excludes single cards, code cards and bulk case/display SKUs via sealed_product_excluded(name, rarity). is_unreleased (set_release_date >= current_date) is a leading sort key for the release sorts so preorder/announced products AND rolling-placeholder dates equal to current_date (the tcgcsv catch-all "Miscellaneous Cards & Products" group + promo sealed items) land at the END of the release sorts instead of the top.';
