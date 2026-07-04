-- Trick or Trade Booster Bundles (a Halloween-themed promotional product line,
-- e.g. "Trick or Trade Booster Bundle") were being swept into the
-- Booster Bundle category by public.sealed_product_category() purely because
-- their name contains the substring "Booster Bundle" — the same word-boundary
-- match used for standard Booster Bundle products (20260706000000).
--
-- Per product request, Trick or Trade products should no longer appear in the
-- Booster Bundle Hot 25 widget. The exclusion is checked before any category
-- match (same early-return pattern as the case/display exclusions), so any
-- Trick or Trade product falls through to null (uncategorized) regardless of
-- what other category keywords its name contains. Uncategorized products keep
-- the same treatment as e.g. Build & Battle Box: still visible in the general
-- sealed catalog grid and the combined Hot Sealed 25 widget, just absent from
-- every per-category row.

create or replace function public.sealed_product_category(p_name text)
  returns text
  language sql
  immutable
as $function$
  select case
    when p_name is null then null
    when p_name ~* '\ycase\y' and p_name !~* 'case file|pencil case|on the case' then null
    when p_name ~* '\ydisplay\y' then null
    when p_name ~* '\ytrick or trade\y' then null
    when p_name ~* '\yelite trainer box\y' then 'elite_trainer_box'
    when p_name ~* '\ybooster bundle\y' then 'booster_bundle'
    when p_name ~* '\ybooster box\y' then 'booster_box'
    when p_name ~* '\y(tin|pin collection|collection box)\y' then 'collection_tin'
    else null
  end;
$function$;
