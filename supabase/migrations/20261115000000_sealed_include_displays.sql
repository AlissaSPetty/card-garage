-- ---------------------------------------------------------------------------
-- 20261115000000_sealed_include_displays.sql
--
-- Show "Display" SKUs in the sealed catalog. Cases stay excluded.
--
-- WHY. sealed_product_excluded() (20261003000000 / 20261003020000) hid every
-- name matching '\ydisplay\y' on the theory that a display, like a case, is a
-- bulk shipping unit "never what a collector means by sealed product". That
-- is true of a CASE (a carton of 6-10 displays/boxes) but not of a DISPLAY:
-- it is the retail box of N units, the same tier as a booster box, sold
-- direct to collectors (e.g. Walmart lists "Pokemon TCG 30th Celebration Mini
-- Tin Display"). Measured on prod 2026-12-20: the rule hid 93 products — 25
-- Build & Battle box displays, 19 mini tin displays, 12 Poke Ball tin
-- displays, 8 theme deck displays, 7 booster bundle displays (151, Prismatic
-- Evolutions, ...), and a tail of pin/tournament/prerelease displays.
--
-- WHAT.
--   * sealed_product_excluded(name, rarity): drop the display branch.
--   * sealed_product_category(name): drop the matching display branch (the two
--     must stay in agreement — see 20261003000000's comment). Displays now
--     classify by the rest of their name: "Mini Tin Display" / "Poke Ball Tin
--     Display" -> collection_tin, "Booster Bundle Display" -> booster_bundle;
--     names with no category keyword (Build & Battle, Theme Deck) stay null
--     and appear only in the All Sealed tab, like any other uncategorised SKU.
--   * NO REINDEX of the two expression indexes over sealed_product_category()
--     — a deliberate exception to the 20260709020000 lesson, because no stored
--     entry changes value: their partial predicate (20260708000000) excludes
--     every display name, and 0 prod rows match both 'display' and the
--     case-file lookaside (measured 2026-12-20). New/updated rows are indexed
--     with the new body anyway. A first revision did REINDEX; it hit the
--     statement timeout on `db push` (pokemon_card_images had ~327k dead
--     tuples from an 11-day idle-in-transaction session) and rolled back.
--
-- NOT CHANGED.
--   * The partial-index predicates (still exclude case|display). Measured: the
--     view's planner path never uses them (the inlined CASE in its WHERE does
--     not imply the predicate), so they gain nothing from a rebuild.
--   * Sold comps / deal identity. sealed_unit_class.ts already classes
--     displays as a multi-unit "display" class, and 20261112000000 removed the
--     unit-contaminated browse_estimate comps they had — so they surface with
--     clean pricing.
--   * dashboard_hot_sealed_movers(_by_category): finalize partitions by
--     sealed_product_category(), so categorised displays phase in on the next
--     finalize. Neither table has a frontend reader.
--   * pokemon_sealed_products_browse: its WHERE already calls the helper, so
--     the view picks the change up with no redefinition.
-- ---------------------------------------------------------------------------

create or replace function public.sealed_product_excluded(p_name text, p_rarity text)
  returns boolean
  language sql
  immutable
as $function$
  select case
    -- A rarity means it is a CARD. Sealed product never carries one; an
    -- unnumbered single (World Championship deck cards, League promos, prize
    -- pack cards, jumbo promos, unnumbered energies) always does. Empty string
    -- is treated as absent — the catalog stores 'None' and 'Unconfirmed' as
    -- real rarity values, but a blank is not a claim.
    when coalesce(btrim(p_rarity), '') <> '' then true
    when p_name is null then false
    -- Redemption slips, not product.
    when p_name ~* 'code card' then true
    -- Bulk SKUs: a case is a shipping carton of displays/boxes, priced per
    -- pallet and never what a collector means by "sealed product". The
    -- negative lookaside keeps real products whose NAME contains "case"
    -- ("Detective Pikachu Case File", pencil cases). A "display" (the retail
    -- box of N units) is NOT excluded — 20261115000000.
    when p_name ~* '\ycase\y' and p_name !~* 'case file|pencil case|on the case' then true
    else false
  end;
$function$;

comment on function public.sealed_product_excluded(text, text) is
  'True when a card_number-less product should be kept OUT of the sealed catalog: single cards (any non-blank rarity), code cards (digital redemption slips) and bulk case SKUs. Displays are included since 20261115000000. The single definition behind pokemon_sealed_products_browse''s WHERE clause. public.sealed_product_category() returns null for the same names and must stay in agreement — it is not refactored to call this because two expression indexes cache its output (see 20260709020000).';

create or replace function public.sealed_product_category(p_name text)
  returns text
  language sql
  immutable
as $function$
  select case
    when p_name is null then null
    when p_name ~* 'code card' then null
    when p_name ~* '\ycase\y' and p_name !~* 'case file|pencil case|on the case' then null
    when p_name ~* '\ytrick or trade\y' then null
    when p_name ~* '\ycostco\y' then 'retail_stores'
    when p_name ~* 'sam''s club|sams club' then 'retail_stores'
    when p_name ~* '\ytarget exclusive\y' then 'retail_stores'
    when p_name ~* '\yelite trainer box\y' then 'elite_trainer_box'
    when p_name ~* '\ybooster bundle\y' then 'booster_bundle'
    when p_name ~* '\ybooster box\y' then 'booster_box'
    when p_name ~* '\y(tin|pin collection|collection box)\y' then 'collection_tin'
    when p_name ~* '\ybooster pack\y' and p_name !~* 'blister|bundle' then 'single_pack'
    else null
  end;
$function$;

comment on view public.pokemon_sealed_products_browse is
  'Paginated sealed-product browse source for the sealed dashboard grid. Unlike dashboard_hot_sealed_movers(_by_category), not capped at 25 rows. Excludes single cards, code cards and bulk case SKUs via sealed_product_excluded(name, rarity) (displays included since 20261115000000). is_unreleased (set_release_date >= current_date) is a leading sort key for the release sorts so preorder/announced products AND rolling-placeholder dates equal to current_date (the tcgcsv catch-all "Miscellaneous Cards & Products" group + promo sealed items) land at the END of the release sorts instead of the top. name_lc (20261113000000) is the case-folded, whitespace-collapsed full name — the /search exact filter for a header Sealed-suggestion pick.';
