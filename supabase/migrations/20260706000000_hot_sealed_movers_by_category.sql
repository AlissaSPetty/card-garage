-- Per-category "Hot 25" widgets for sealed products (Booster Box, Elite
-- Trainer Box, Booster Bundle, Collection Box / Tin), alongside the existing
-- combined Hot Sealed 25 widget. Categorization is name-based (no structured
-- product-type column exists on pokemon_card_images — same constraint noted
-- in 20260705010000/20260705020000), via public.sealed_product_category().
--
-- Case/Display bulk-quantity variants are excluded from every category, same
-- rule as the combined widget. Uncategorized sealed products (Build & Battle
-- Box, blister packs, etc.) are not yet assigned a category and simply don't
-- appear in any per-category row — they still surface in the combined Hot
-- Sealed 25 widget.

create or replace function public.sealed_product_category(p_name text)
  returns text
  language sql
  immutable
as $function$
  select case
    when p_name is null then null
    when p_name ~* '\ycase\y' and p_name !~* 'case file|pencil case|on the case' then null
    when p_name ~* '\ydisplay\y' then null
    when p_name ~* '\yelite trainer box\y' then 'elite_trainer_box'
    when p_name ~* '\ybooster bundle\y' then 'booster_bundle'
    when p_name ~* '\ybooster box\y' then 'booster_box'
    when p_name ~* '\y(tin|pin collection|collection box)\y' then 'collection_tin'
    else null
  end;
$function$;

create table if not exists public.dashboard_hot_sealed_movers_by_category (
  category text not null check (category in ('booster_box', 'elite_trainer_box', 'booster_bundle', 'collection_tin')),
  pokemon_card_image_id uuid not null references public.pokemon_card_images (id) on delete cascade,
  rank int not null check (rank >= 1 and rank <= 25),
  tcgplayer_card_max_abs_price_delta_cents int not null,
  tcgplayer_card_price_delta_sign int not null,
  updated_at timestamptz not null default now(),
  primary key (category, pokemon_card_image_id)
);

create unique index if not exists dashboard_hot_sealed_movers_by_category_rank_uidx
  on public.dashboard_hot_sealed_movers_by_category (category, rank);

alter table public.dashboard_hot_sealed_movers_by_category enable row level security;

create policy "authenticated users can read hot sealed movers by category"
  on public.dashboard_hot_sealed_movers_by_category
  for select
  to authenticated
  using (true);

-- ── Recreate both finalize_listing_catalog_generation_bump() overloads ───────
-- Bodies copied from 20260705020000_hot_sealed_movers_exclude_display.sql
-- (the live definitions) with a third delete+insert block added for the
-- per-category table.

CREATE OR REPLACE FUNCTION public.finalize_listing_catalog_generation_bump()
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  SET statement_timeout TO '10min'
AS $function$
declare
  v_new_generation bigint;
  v_hot_count      int;
  v_prev_hot_ids   uuid[];
  v_card           record;
  v_finish         public.market_rss_card_type;
begin
  perform public.refresh_tcgplayer_price_deltas();

  lock table public.listing_catalog_meta in row exclusive mode;
  lock table public.dashboard_hot_movers in row exclusive mode;
  lock table public.dashboard_hot_sealed_movers in row exclusive mode;
  lock table public.dashboard_hot_sealed_movers_by_category in row exclusive mode;

  select array_agg(pokemon_card_image_id) into v_prev_hot_ids
    from public.dashboard_hot_movers;

  delete from public.dashboard_hot_movers where true;
  insert into public.dashboard_hot_movers (
    pokemon_card_image_id,
    rank,
    tcgplayer_card_max_abs_price_delta_cents,
    tcgplayer_card_price_delta_sign,
    updated_at
  )
  select
    v.id,
    row_number() over (
      order by
        v.tcgplayer_card_max_abs_price_delta_cents desc nulls last,
        v.name asc,
        v.id asc
    ) as rank,
    v.tcgplayer_card_max_abs_price_delta_cents,
    coalesce(v.tcgplayer_card_price_delta_sign, 0),
    now()
  from public.pokemon_card_images_with_market_activity v
  where v.tcgplayer_card_max_abs_price_delta_cents is not null
    and v.tcgplayer_price_cents is not null
    and v.card_number is not null
  limit 24;

  get diagnostics v_hot_count = row_count;

  delete from public.dashboard_hot_sealed_movers where true;
  insert into public.dashboard_hot_sealed_movers (
    pokemon_card_image_id,
    rank,
    tcgplayer_card_max_abs_price_delta_cents,
    tcgplayer_card_price_delta_sign,
    updated_at
  )
  select
    v.id,
    row_number() over (
      order by
        v.tcgplayer_card_max_abs_price_delta_cents desc nulls last,
        v.name asc,
        v.id asc
    ) as rank,
    v.tcgplayer_card_max_abs_price_delta_cents,
    coalesce(v.tcgplayer_card_price_delta_sign, 0),
    now()
  from public.pokemon_card_images_with_market_activity v
  where v.tcgplayer_card_max_abs_price_delta_cents is not null
    and v.tcgplayer_price_cents is not null
    and (v.card_number is null or trim(v.card_number) = '')
    and not (
      v.name ~* '\y(case|display)\y'
      and v.name !~* 'case file|pencil case|on the case'
    )
  limit 25;

  delete from public.dashboard_hot_sealed_movers_by_category where true;
  insert into public.dashboard_hot_sealed_movers_by_category (
    category,
    pokemon_card_image_id,
    rank,
    tcgplayer_card_max_abs_price_delta_cents,
    tcgplayer_card_price_delta_sign,
    updated_at
  )
  select category, id, rank, delta_cents, delta_sign, now()
  from (
    select
      v.id,
      public.sealed_product_category(v.name) as category,
      v.tcgplayer_card_max_abs_price_delta_cents as delta_cents,
      coalesce(v.tcgplayer_card_price_delta_sign, 0) as delta_sign,
      row_number() over (
        partition by public.sealed_product_category(v.name)
        order by
          v.tcgplayer_card_max_abs_price_delta_cents desc nulls last,
          v.name asc,
          v.id asc
      ) as rank
    from public.pokemon_card_images_with_market_activity v
    where v.tcgplayer_card_max_abs_price_delta_cents is not null
      and v.tcgplayer_price_cents is not null
      and (v.card_number is null or trim(v.card_number) = '')
      and public.sealed_product_category(v.name) is not null
  ) ranked
  where rank <= 25;

  for v_card in
    select dhm.pokemon_card_image_id, dhm.rank, pci.card_number
      from public.dashboard_hot_movers dhm
      join public.pokemon_card_images pci on pci.id = dhm.pokemon_card_image_id
      where v_prev_hot_ids is null
         or dhm.pokemon_card_image_id != all(v_prev_hot_ids)
      order by dhm.rank asc
  loop
    if v_card.card_number is null or trim(v_card.card_number) = '' then
      perform public.market_sold_enqueue(
        v_card.pokemon_card_image_id,
        'Normal'::public.market_rss_card_type,
        99
      );
    else
      for v_finish in
        select f from public.tcgplayer_active_finishes(v_card.pokemon_card_image_id) as f
      loop
        perform public.market_sold_enqueue(v_card.pokemon_card_image_id, v_finish, 99);
      end loop;
    end if;
  end loop;

  update public.listing_catalog_meta
  set
    tcgcsv_catalog_generation = tcgcsv_catalog_generation + 1,
    tcgcsv_ingest_running = false,
    updated_at = now()
  where id = true
  returning tcgcsv_catalog_generation into v_new_generation;

  insert into public.ingest_run_log (
    function_name, triggered_by, ok, done, items_processed, meta
  )
  values (
    'catalog-finalize',
    'manual',
    true,
    true,
    v_hot_count,
    jsonb_build_object('generation', v_new_generation)
  );

  return v_new_generation;
end;
$function$;


CREATE OR REPLACE FUNCTION public.finalize_listing_catalog_generation_bump(p_triggered_by text DEFAULT 'manual')
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  SET statement_timeout TO '10min'
AS $function$
declare
  v_new_generation  bigint;
  v_hot_count       int;
  v_start           timestamptz;
  v_delta_start     timestamptz;
  v_delta_ms        int;
  v_duration_ms     int;
  v_prev_hot_ids    uuid[];
  v_card            record;
  v_finish          public.market_rss_card_type;
begin
  v_start := clock_timestamp();

  v_delta_start := clock_timestamp();
  perform public.refresh_tcgplayer_price_deltas();
  v_delta_ms := (extract(epoch from (clock_timestamp() - v_delta_start)) * 1000)::int;

  lock table public.listing_catalog_meta in row exclusive mode;
  lock table public.dashboard_hot_movers in row exclusive mode;
  lock table public.dashboard_hot_sealed_movers in row exclusive mode;
  lock table public.dashboard_hot_sealed_movers_by_category in row exclusive mode;

  select array_agg(pokemon_card_image_id) into v_prev_hot_ids
    from public.dashboard_hot_movers;

  delete from public.dashboard_hot_movers where true;
  insert into public.dashboard_hot_movers (
    pokemon_card_image_id,
    rank,
    tcgplayer_card_max_abs_price_delta_cents,
    tcgplayer_card_price_delta_sign,
    updated_at
  )
  select
    v.id,
    row_number() over (
      order by
        v.tcgplayer_card_max_abs_price_delta_cents desc nulls last,
        v.name asc,
        v.id asc
    ) as rank,
    v.tcgplayer_card_max_abs_price_delta_cents,
    coalesce(v.tcgplayer_card_price_delta_sign, 0),
    now()
  from public.pokemon_card_images_with_market_activity v
  where v.tcgplayer_card_max_abs_price_delta_cents is not null
    and v.tcgplayer_price_cents is not null
    and v.card_number is not null
  limit 24;

  get diagnostics v_hot_count = row_count;

  delete from public.dashboard_hot_sealed_movers where true;
  insert into public.dashboard_hot_sealed_movers (
    pokemon_card_image_id,
    rank,
    tcgplayer_card_max_abs_price_delta_cents,
    tcgplayer_card_price_delta_sign,
    updated_at
  )
  select
    v.id,
    row_number() over (
      order by
        v.tcgplayer_card_max_abs_price_delta_cents desc nulls last,
        v.name asc,
        v.id asc
    ) as rank,
    v.tcgplayer_card_max_abs_price_delta_cents,
    coalesce(v.tcgplayer_card_price_delta_sign, 0),
    now()
  from public.pokemon_card_images_with_market_activity v
  where v.tcgplayer_card_max_abs_price_delta_cents is not null
    and v.tcgplayer_price_cents is not null
    and (v.card_number is null or trim(v.card_number) = '')
    and not (
      v.name ~* '\y(case|display)\y'
      and v.name !~* 'case file|pencil case|on the case'
    )
  limit 25;

  delete from public.dashboard_hot_sealed_movers_by_category where true;
  insert into public.dashboard_hot_sealed_movers_by_category (
    category,
    pokemon_card_image_id,
    rank,
    tcgplayer_card_max_abs_price_delta_cents,
    tcgplayer_card_price_delta_sign,
    updated_at
  )
  select category, id, rank, delta_cents, delta_sign, now()
  from (
    select
      v.id,
      public.sealed_product_category(v.name) as category,
      v.tcgplayer_card_max_abs_price_delta_cents as delta_cents,
      coalesce(v.tcgplayer_card_price_delta_sign, 0) as delta_sign,
      row_number() over (
        partition by public.sealed_product_category(v.name)
        order by
          v.tcgplayer_card_max_abs_price_delta_cents desc nulls last,
          v.name asc,
          v.id asc
      ) as rank
    from public.pokemon_card_images_with_market_activity v
    where v.tcgplayer_card_max_abs_price_delta_cents is not null
      and v.tcgplayer_price_cents is not null
      and (v.card_number is null or trim(v.card_number) = '')
      and public.sealed_product_category(v.name) is not null
  ) ranked
  where rank <= 25;

  for v_card in
    select dhm.pokemon_card_image_id, dhm.rank, pci.card_number
      from public.dashboard_hot_movers dhm
      join public.pokemon_card_images pci on pci.id = dhm.pokemon_card_image_id
      where v_prev_hot_ids is null
         or dhm.pokemon_card_image_id != all(v_prev_hot_ids)
      order by dhm.rank asc
  loop
    if v_card.card_number is null or trim(v_card.card_number) = '' then
      perform public.market_sold_enqueue(
        v_card.pokemon_card_image_id,
        'Normal'::public.market_rss_card_type,
        99
      );
    else
      for v_finish in
        select f from public.tcgplayer_active_finishes(v_card.pokemon_card_image_id) as f
      loop
        perform public.market_sold_enqueue(v_card.pokemon_card_image_id, v_finish, 99);
      end loop;
    end if;
  end loop;

  update public.listing_catalog_meta
  set
    tcgcsv_catalog_generation = tcgcsv_catalog_generation + 1,
    tcgcsv_ingest_running = false,
    updated_at = now()
  where id = true
  returning tcgcsv_catalog_generation into v_new_generation;

  v_duration_ms := (extract(epoch from (clock_timestamp() - v_start)) * 1000)::int;

  insert into public.ingest_run_log (
    function_name, triggered_by, ok, done,
    duration_ms, items_processed, meta
  )
  values (
    'catalog-finalize',
    p_triggered_by,
    true,
    true,
    v_duration_ms,
    v_hot_count,
    jsonb_build_object('generation', v_new_generation, 'delta_refresh_ms', v_delta_ms)
  );

  return v_new_generation;
end;
$function$;
