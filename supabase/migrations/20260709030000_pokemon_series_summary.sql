-- Speed up dashboard grid first load, item 4 (TEMP_GRID_LOAD_PLAN.md): the
-- series-filter dropdown source, list_distinct_pokemon_series(), did a full
-- GROUP BY scan of pokemon_card_images on every call (3.2s cold). Materialize
-- the aggregate into a small summary table, refreshed alongside the other
-- catalog rollups in finalize_listing_catalog_generation_bump(), and read
-- from it instead.

create table public.pokemon_series_summary (
  series text primary key,
  sort_newest date
);

alter table public.pokemon_series_summary enable row level security;

create policy "authenticated users can read pokemon series summary"
  on public.pokemon_series_summary
  for select
  to authenticated
  using (true);

grant select on public.pokemon_series_summary to authenticated;

create function public.refresh_pokemon_series_summary()
  returns void
  language plpgsql
  security definer
  set search_path = public
as $function$
begin
  delete from public.pokemon_series_summary where true;
  insert into public.pokemon_series_summary (series, sort_newest)
  select
    p.series,
    max(p.set_release_date) as sort_newest
  from public.pokemon_card_images p
  where p.series is not null and btrim(p.series) <> ''
    and p.card_number is not null and btrim(p.card_number) <> ''
  group by p.series;
end;
$function$;

comment on function public.refresh_pokemon_series_summary() is
  'Repopulates pokemon_series_summary from pokemon_card_images. Called by finalize_listing_catalog_generation_bump() after refresh_tcgplayer_price_deltas(); backs list_distinct_pokemon_series().';

-- Backfill.
select public.refresh_pokemon_series_summary();

-- Rewrite list_distinct_pokemon_series() to read the summary table instead of
-- scanning pokemon_card_images directly. Identical signature and output shape.
drop function if exists public.list_distinct_pokemon_series();

create function public.list_distinct_pokemon_series()
returns table (series text, display_name text, sort_newest date)
language sql
stable
security invoker
set search_path = public
as $$
  select
    s.series,
    coalesce(d.csv_series_name, d.display_name, initcap(s.series)) as display_name,
    s.sort_newest
  from public.pokemon_series_summary s
  left join public.pokemon_series_display d on d.series_prefix = s.series
  order by s.sort_newest desc nulls last, s.series;
$$;

comment on function public.list_distinct_pokemon_series() is
  'Distinct series prefixes (single-card rows only), read from pokemon_series_summary; display_name prefers csv_series_name, then TCGdex display_name, then initcap of the raw series value; sorted by newest set release.';

grant execute on function public.list_distinct_pokemon_series() to authenticated;

-- Recreate both finalize_listing_catalog_generation_bump() overloads (bodies
-- copied from 20260706000000_hot_sealed_movers_by_category.sql, the current
-- live definitions — 20260707000000/20260709010000 only touched
-- sealed_product_category()), adding a series-summary refresh right after
-- the price-delta refresh so new series appear on the next catalog finalize.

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
  perform public.refresh_pokemon_series_summary();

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
  perform public.refresh_pokemon_series_summary();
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
