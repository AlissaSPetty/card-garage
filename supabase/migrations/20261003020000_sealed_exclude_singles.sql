-- Sealed catalog: drop single CARDS, not just code cards.
--
-- The sealed predicate has always been "no collector number", which is true of
-- every sealed product and also of a long tail of unnumbered SINGLES: World
-- Championship deck cards, League & Championship promos, Prize Pack cards,
-- Battle Academy stamped cards, jumbo promos, trainer-kit cards, and — the
-- complaint that surfaced this — 379 unnumbered energy cards, which sort to the
-- top of the sealed grid on price-ascending because they cost a dime.
-- Operator call 2026-07-30: no single card belongs in sealed products.
--
-- The discriminator is `rarity`, and it was measured against production rather
-- than assumed. Of the 3,123 rows the view served after 20261003000000:
--
--   * 592 carry a rarity. Every one sampled is a card — 236 World Championship
--     Decks, 99 League & Championship Cards, 48 My First Battle, 74 Battle
--     Academy, 26 trainer kit, 24 Prize Pack, 16 Jumbo Cards, 379 energies.
--   * 0 of the 982 rows in the six real sealed categories (booster_box,
--     elite_trainer_box, collection_tin, single_pack, retail_stores,
--     booster_bundle) carry one. Booster boxes: 0 of 131.
--
-- It also separates the two cleanly INSIDE the sets where both live: "World
-- Championship Decks" holds 236 rarity-bearing cards and 36 rarity-less rows,
-- and all 36 are the physical decks ("2022 World Championship Deck: Rikuto
-- Ohashi (Ice Rider Palkia)"). Same for Prize Pack Series (9 sealed packs
-- remain), My First Battle (2), Battle Academy (1). The only "energy" rows that
-- survive are "Pokemon TCG: Basic Energy Box" and its SWSH twin — real product.
--
-- `artist` was tested as a second signal and is worthless here: NO row in the
-- view has one, cards included, so the ingest evidently does not populate it
-- for these. Rarity is the signal; do not add name pattern-matching on top
-- (cf. sealed_product_category()'s caveats and the series-group table's
-- header — every pattern-based taxonomy in this repo has had to be replaced
-- by measured data).
--
-- KNOWN RISK, accepted and written down rather than guarded: this trusts
-- tcgcsv to leave `rarity` null on products. If a future catalog change starts
-- stamping a rarity on sealed SKUs they would silently vanish from the grid.
-- The symptom would be a sharp drop in sealed row count, which nothing
-- currently alarms on — if this ever fires, that digest metric is the fix, not
-- a retreat to name matching.
--
-- The signature gains a rarity argument, so the 1-arg version from
-- 20261003000000 is dropped after the view is recreated against the new one —
-- two overloads of a predicate this load-bearing would drift.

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
    -- Bulk SKUs: a case/display is a shipping unit of boxes, priced per pallet
    -- and never what a collector means by "sealed product". The negative
    -- lookaside keeps real products whose NAME contains "case"
    -- ("Detective Pikachu Case File", pencil cases).
    when p_name ~* '\ycase\y' and p_name !~* 'case file|pencil case|on the case' then true
    when p_name ~* '\ydisplay\y' then true
    else false
  end;
$function$;

comment on function public.sealed_product_excluded(text, text) is
  'True when a card_number-less row should be kept OUT of the sealed catalog: it is a single card (any non-blank rarity — sealed product never has one), a code card (digital redemption slip), or a bulk case/display SKU. The single definition behind pokemon_sealed_products_browse''s WHERE clause. public.sealed_product_category() returns null for the same NAMES and must stay in agreement on those; it is not refactored to call this because two expression indexes cache its output (see 20260709020000), and it has no rarity to inspect anyway.';

grant execute on function public.sealed_product_excluded(text, text) to anon, authenticated, service_role;

-- Column list written out in full, never `pci.*`: `create or replace view`
-- matches the stored view's columns by name AND position, and `pci.*` expands
-- in the table's PHYSICAL column order, which differs between prod and a
-- database built by replaying these migrations (see 20260924000000's header).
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
  and not public.sealed_product_excluded(pci.name, pci.rarity);

comment on view public.pokemon_sealed_products_browse is
  'Paginated sealed-product browse source for the sealed dashboard grid. Unlike dashboard_hot_sealed_movers(_by_category), not capped at 25 rows. Excludes single cards, code cards and bulk case/display SKUs via sealed_product_excluded(name, rarity). is_unreleased (set_release_date > current_date) is a leading sort key for the release sorts so preorder/announced products land at the end of the grid instead of the top.';

-- Now unreferenced: the view above is the only caller, and it binds the 2-arg
-- overload. Dropped so a future edit cannot land on the stale one.
drop function if exists public.sealed_product_excluded(text);
