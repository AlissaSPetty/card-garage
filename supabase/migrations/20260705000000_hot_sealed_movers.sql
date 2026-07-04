-- "Hot Sealed 25" widget: parallel top-mover table for sealed products
-- (booster boxes, cases, bundles — card_number null/blank), mirroring
-- dashboard_hot_movers for singles. Price-only: no sold-comp enqueue,
-- since no sold-comp source can serve sealed products today
-- (20260704120000_exclude_sealed_products_sold_comps.sql).

create table if not exists public.dashboard_hot_sealed_movers (
  pokemon_card_image_id uuid primary key references public.pokemon_card_images (id) on delete cascade,
  rank int not null check (rank >= 1 and rank <= 25),
  tcgplayer_card_max_abs_price_delta_cents int not null,
  tcgplayer_card_price_delta_sign int not null,
  updated_at timestamptz not null default now()
);

create unique index if not exists dashboard_hot_sealed_movers_rank_uidx
  on public.dashboard_hot_sealed_movers (rank);

alter table public.dashboard_hot_sealed_movers enable row level security;

create policy "authenticated users can read hot sealed movers"
  on public.dashboard_hot_sealed_movers
  for select
  to authenticated
  using (true);

-- ── Recreate both finalize_listing_catalog_generation_bump() overloads ───────
-- Bodies copied from 20260626032200_finalize_verifier_and_fix_log_table.sql
-- (the live definitions) with a second delete+insert block added for the
-- sealed table. The new-entrant sold-comp enqueue loop is left untouched and
-- is not extended to sealed rows — sealed products have no sold-comp source.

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
  limit 25;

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
  limit 25;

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
