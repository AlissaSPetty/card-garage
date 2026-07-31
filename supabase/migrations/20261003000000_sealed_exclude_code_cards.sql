-- Sealed catalog: drop code cards. They are not sealed product.
--
-- A TCGplayer "Code Card" is the paper slip inside a booster pack that redeems
-- a digital pack in Pokemon TCG Live. It carries no card number, so the sealed
-- predicate (blank card_number) has always swept it into the sealed grid, where
-- it sits at a few cents next to booster boxes and elite trainer boxes.
-- Operator call 2026-07-30: it is not a sealed product and does not belong in
-- the sealed catalog.
--
-- public.sealed_product_category() has ALREADY returned null for these since
-- 20260706000000, which is why the per-category sealed widgets never showed
-- them — only the uncategorised "all sealed" grid did, via this view.
--
-- The case/display exclusion this view already carried is folded into the same
-- helper so the sealed catalog has ONE definition of "not really a sealed
-- product" instead of a regex repeated per call site (cf.
-- low_value_price_threshold_cents(), 20260930000000).
--
-- Deliberately NOT touched:
--
-- 1. public.sealed_product_category(). Refactoring it to call the helper would
--    be a pure no-op on its output, but two expression indexes
--    (idx_pokemon_card_images_sealed_category_hot/_release) cache its results
--    at build time, so redefining the function obliges a REINDEX of both —
--    20260709020000 exists solely because that step was missed once. No output
--    change, no reindex, no touch. Its 'code card' arm and this helper's must
--    stay in agreement.
--
-- 2. finalize_listing_catalog_generation_bump(). Its uncategorised
--    dashboard_hot_sealed_movers insert has no code-card filter, but that table
--    has NO frontend reader (the sealed dashboard reads this view; the
--    per-category widgets read dashboard_hot_sealed_movers_by_category, which
--    the null category already excludes). Rewriting both 160-line overloads to
--    filter a table nobody reads is transcription risk for no user-visible
--    gain. If that table ever gains a reader, filter it there.
--
-- 3. The collection's own sealed test (blank card_number, `isSealed` in
--    usePortfolioValuation.ts). A collector who owns a code card must keep
--    seeing it — the ownership predicate must never drop something someone
--    owns. It simply has no row in this catalog view, which the collection's
--    sealed metrics already treat as the "Other" bucket (same as a case).

create or replace function public.sealed_product_excluded(p_name text)
  returns boolean
  language sql
  immutable
as $function$
  select case
    when p_name is null then false
    -- Redemption slips, not product.
    when p_name ~* 'code card' then true
    -- Bulk SKUs: a case/display is a shipping unit of boxes, priced per pallet
    -- and never what a collector means by "sealed product". The negative
    -- lookaside keeps real products whose NAME contains "case"
    -- ("Detective Pikachu Case File", pencil cases).
    when p_name ~* '\ycase\y' and p_name !~* 'case file|pencil case|on the case' then true
    when p_name ~* '\ydisplay\y' then true
    else false
  end;
$function$;

comment on function public.sealed_product_excluded(text) is
  'True when a card_number-less product should be kept OUT of the sealed catalog: code cards (digital redemption slips) and bulk case/display SKUs. The single definition behind pokemon_sealed_products_browse''s WHERE clause. public.sealed_product_category() returns null for the same names and must stay in agreement — it is not refactored to call this because two expression indexes cache its output (see 20260709020000).';

-- security_invoker view read by anon (20260810000000) — the helper is plain
-- SECURITY INVOKER SQL, so it needs EXECUTE for the roles that read the view.
grant execute on function public.sealed_product_excluded(text) to anon, authenticated, service_role;

-- Column list written out in full, never `pci.*`: `create or replace view`
-- matches the stored view's columns by name AND position, and `pci.*` expands
-- in the table's PHYSICAL column order, which differs between prod and a
-- database built by replaying these migrations. See 20260924000000's header —
-- an earlier revision of that migration broke every fresh replay this way.
-- Copied verbatim from 20260924000000; only the WHERE clause changed.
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
  and not public.sealed_product_excluded(pci.name);

comment on view public.pokemon_sealed_products_browse is
  'Paginated sealed-product browse source for the sealed dashboard grid. Unlike dashboard_hot_sealed_movers(_by_category), not capped at 25 rows. Excludes code cards and bulk case/display SKUs via sealed_product_excluded(name). is_unreleased (set_release_date > current_date) is a leading sort key for the release sorts so preorder/announced products land at the end of the grid instead of the top.';
