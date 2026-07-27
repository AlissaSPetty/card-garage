-- Sealed grid: sort not-yet-released products to the END of the release sorts.
--
-- The sealed grid defaults to release_new (set_release_date DESC), which put
-- preorder/announced products at the very top — on 2026-07-25 that was 34
-- products from sets dated up to ~7 weeks out, ahead of everything actually
-- purchasable. Operator call: unreleased belongs at the end of the grid.
--
-- Implemented as a computed view column rather than a client-side sort: the
-- sealed grid is server-paginated (25/page), so anything the client reorders
-- only reorders the current page.
--
-- `is_unreleased` is NULL when set_release_date is NULL. Ordered
-- `asc nullslast` that reads false → true → null, i.e. released first, then
-- announced, then undated — which is also the ordering an undated product
-- should get if one ever appears (today the catalog has zero).
--
-- current_date makes the column volatile-per-statement (the view is already
-- non-materialized, so it re-evaluates per query, which is what we want the
-- day a set actually drops). No new index: 4.4k sealed rows sort in memory in
-- well under the statement budget, and the leading boolean key means the
-- release sorts no longer match idx_pokemon_card_images_sealed_release's scan
-- direction anyway. Revisit only if the sealed catalog grows an order of
-- magnitude.
--
-- `create or replace` (not drop/create): the new column is appended last, so
-- grants and dependents survive untouched.
--
-- The column list is written out rather than `pci.*` — deliberately, and it must
-- stay that way. `create or replace view` requires the leading columns to match
-- the stored view's by name AND position, and `pci.*` expands in the table's
-- PHYSICAL column order, which is not the same on prod as on a database built by
-- replaying these migrations. 20260716000000 expanded this exact list for that
-- reason ("so the view definition can never depend on the physical column order
-- of pokemon_card_images"); an earlier revision of this migration reverted it to
-- `pci.*`, which applied cleanly to prod (whose physical order happens to match
-- the list it was written from) but failed on every fresh replay with:
--
--   ERROR: cannot change name of view column "tcgplayer_product_id"
--          to "tcgplayer_price_cents" (SQLSTATE 42P16)
--
-- That broke `supabase db reset`, shadow-DB builds, and the schema-drift check —
-- the same check that caught 20260918000000. Corrected 2026-07-26; prod was
-- unaffected either way, since this migration was already applied there.
--
-- If a column is ever added to pokemon_card_images, add it to this list too (at
-- the end of the pci block, before `category`) or the view silently stops
-- exposing it.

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
  (pci.set_release_date > current_date) as is_unreleased
from public.pokemon_card_images pci
where (pci.card_number is null or trim(pci.card_number) = '')
  and not (
    pci.name ~* '\y(case|display)\y'
    and pci.name !~* 'case file|pencil case|on the case'
  );

comment on view public.pokemon_sealed_products_browse is
  'Paginated sealed-product browse source for the sealed dashboard grid. Unlike dashboard_hot_sealed_movers(_by_category), not capped at 25 rows. is_unreleased (set_release_date > current_date) is a leading sort key for the release sorts so preorder/announced products land at the end of the grid instead of the top.';
