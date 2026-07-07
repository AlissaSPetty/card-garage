-- New "Retail Stores" sealed-product category (big-box retailer exclusives:
-- Costco, Sam's Club, Target). These products currently scatter across the
-- existing categories purely because their name also happens to contain
-- "Elite Trainer Box"/"Booster Bundle"/"Tin" etc. (e.g. "Costco Pokemon
-- Evolving Skies Elite Trainer Box and Tin" -> elite_trainer_box), so the
-- retailer check must run before those branches to reclassify them here
-- instead. Products are still visible in the combined Hot Sealed Products /
-- "All Sealed Products" tab (public.sealed_product_category() only affects
-- the per-category tables/view, never the base catalog or the "all" tab).
create or replace function public.sealed_product_category(p_name text)
  returns text
  language sql
  immutable
as $function$
  select case
    when p_name is null then null
    when p_name ~* 'code card' then null
    when p_name ~* '\ycase\y' and p_name !~* 'case file|pencil case|on the case' then null
    when p_name ~* '\ydisplay\y' then null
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

alter table public.dashboard_hot_sealed_movers_by_category drop constraint dashboard_hot_sealed_movers_by_category_category_check;
alter table public.dashboard_hot_sealed_movers_by_category
  add constraint dashboard_hot_sealed_movers_by_category_category_check
  check (category in ('booster_box', 'elite_trainer_box', 'booster_bundle', 'collection_tin', 'single_pack', 'retail_stores'));

-- No change needed to finalize_listing_catalog_generation_bump(): its
-- per-category insert already partitions by public.sealed_product_category(v.name)
-- and inserts every non-null category dynamically, so retail_stores phases
-- in on the next finalize with no further migration.
