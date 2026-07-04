-- Add a fifth per-category Hot 25 row: single_pack (individual booster
-- packs, e.g. "151 Booster Pack", "Astral Radiance Sleeved Booster Pack").
--
-- While adding this, fix a latent bug found in public.sealed_product_category
-- (20260706000000): TCGplayer's digital "Code Card - <product>" SKUs (e.g.
-- "Code Card - Fusion Strike Elite Trainer Box", "Code Card - Paldean Fates
-- Tin [Charizard ex]") were matching booster_box/elite_trainer_box/
-- booster_bundle/collection_tin by name even though they're online codes, not
-- physical sealed product. None have ranked into a top-25 category yet (all
-- checked clean on prod as of this migration), but the exclusion is added
-- now before it silently corrupts a ranking.
--
-- single_pack matches '\ybooster pack\y' excluding blister multi-packs
-- (e.g. "2-Pack Blister Pack [...]" says "Blister Pack", not "Booster Pack",
-- so no overlap there) and "... Booster Pack ... Bundle" multi-pack SKUs
-- (e.g. "Booster Pack Art Bundle [Set of 4]", "Sleeved Booster Pack Bundle
-- [Set of 8]") which are bulk products despite containing the phrase
-- "Booster Pack". Verified against the full "%booster pack%" sample
-- (2026-07-07): 197 rows match after exclusions, all genuine single packs
-- (including "Sleeved Booster Pack" — an individually-sleeved single pack,
-- not a bulk SKU). "Trick or Trade Booster Bundle 2024 - Mini Booster Pack"
-- also matched pre-exclusion — it's already excluded by the pre-existing
-- '\ytrick or trade\y' rule (20260706010000), carried forward below.
--
-- This CREATE OR REPLACE carries forward the '\ytrick or trade\y' exclusion
-- added in 20260706010000 — omitting it here would silently regress that fix.

CREATE OR REPLACE FUNCTION public.sealed_product_category(p_name text)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
AS $function$
  select case
    when p_name is null then null
    when p_name ~* 'code card' then null
    when p_name ~* '\ycase\y' and p_name !~* 'case file|pencil case|on the case' then null
    when p_name ~* '\ydisplay\y' then null
    when p_name ~* '\ytrick or trade\y' then null
    when p_name ~* '\yelite trainer box\y' then 'elite_trainer_box'
    when p_name ~* '\ybooster bundle\y' then 'booster_bundle'
    when p_name ~* '\ybooster box\y' then 'booster_box'
    when p_name ~* '\y(tin|pin collection|collection box)\y' then 'collection_tin'
    when p_name ~* '\ybooster pack\y' and p_name !~* 'blister|bundle' then 'single_pack'
    else null
  end;
$function$;

alter table public.dashboard_hot_sealed_movers_by_category drop constraint dashboard_hot_sealed_movers_by_category_category_check;
alter table public.dashboard_hot_sealed_movers_by_category
  add constraint dashboard_hot_sealed_movers_by_category_category_check
  check (category in ('booster_box', 'elite_trainer_box', 'booster_bundle', 'collection_tin', 'single_pack'));

-- No change needed to finalize_listing_catalog_generation_bump(): its
-- per-category insert already partitions by public.sealed_product_category(v.name)
-- and inserts every non-null category dynamically, so single_pack phases in
-- on the next finalize with no further migration.
