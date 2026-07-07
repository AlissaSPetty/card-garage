-- POST-05: hot-mover-membership alerts, reusing POST-04's alert_subscriptions
-- table/dispatcher per the plan (a second condition value, not a second
-- table). "Entered Hot 24" needs a persisted diff — dashboard_hot_movers only
-- ever holds today's top-24, no history — so this adds a small append-only
-- log fed by the new-entrant detection finalize_listing_catalog_generation_bump()
-- already computes (v_prev_hot_ids diff) for the sold-comp priority enqueue.

create table public.dashboard_hot_mover_entries (
  id bigserial primary key,
  pokemon_card_image_id uuid not null references public.pokemon_card_images (id) on delete cascade,
  entered_at timestamptz not null default now()
);

create index idx_dashboard_hot_mover_entries_card_entered
  on public.dashboard_hot_mover_entries (pokemon_card_image_id, entered_at desc);

comment on table public.dashboard_hot_mover_entries is
  'POST-05: append-only log of cards newly entering dashboard_hot_movers, written by finalize_listing_catalog_generation_bump(). Backs due_hot_mover_alerts().';

alter table public.dashboard_hot_mover_entries enable row level security;

create policy dashboard_hot_mover_entries_operator_select on public.dashboard_hot_mover_entries
  for select to authenticated using ((select public.is_operator()));

-- ---------------------------------------------------------------------------
-- alert_subscriptions: allow a threshold-free 'hot_mover_enter' kind.
-- ---------------------------------------------------------------------------
alter table public.alert_subscriptions drop constraint alert_subscriptions_alert_kind_check;
alter table public.alert_subscriptions add constraint alert_subscriptions_alert_kind_check
  check (alert_kind in ('sold_above', 'sold_below', 'hot_mover_enter'));

alter table public.alert_subscriptions alter column threshold_cents drop not null;
alter table public.alert_subscriptions drop constraint alert_subscriptions_threshold_cents_check;
alter table public.alert_subscriptions add constraint alert_subscriptions_threshold_cents_check
  check (
    (alert_kind = 'hot_mover_enter' and threshold_cents is null)
    or (alert_kind in ('sold_above', 'sold_below') and threshold_cents > 0)
  );

-- The table's existing unique index includes threshold_cents, which is NULL
-- for hot_mover_enter rows — NULLs don't collide under a plain unique index,
-- so without this a user could create duplicate hot_mover_enter subscriptions
-- on the same card. card_type is irrelevant to hot-mover membership (a
-- placeholder value on insert — see useAlerts.ts), so it's excluded here too.
create unique index alert_subscriptions_hot_mover_unique
  on public.alert_subscriptions (user_id, pokemon_card_image_id)
  where alert_kind = 'hot_mover_enter';

create or replace function public.due_hot_mover_alerts()
returns table (
  alert_id uuid,
  user_id uuid,
  pokemon_card_image_id uuid,
  card_name text,
  entered_at timestamptz
)
language sql
stable
as $$
  select distinct on (a.id)
    a.id,
    a.user_id,
    a.pokemon_card_image_id,
    c.name,
    e.entered_at
  from public.alert_subscriptions a
  join public.dashboard_hot_movers dhm
    on dhm.pokemon_card_image_id = a.pokemon_card_image_id
  join public.dashboard_hot_mover_entries e
    on e.pokemon_card_image_id = a.pokemon_card_image_id
   and e.entered_at > coalesce(a.last_triggered_at, a.created_at)
  join public.pokemon_card_images c
    on c.id = a.pokemon_card_image_id
  where a.alert_kind = 'hot_mover_enter'
  order by a.id, e.entered_at desc;
$$;

grant execute on function public.due_hot_mover_alerts() to service_role;

-- ---------------------------------------------------------------------------
-- Recreate both finalize_listing_catalog_generation_bump() overloads (bodies
-- copied from 20260709030000_pokemon_series_summary.sql, the current live
-- definitions), adding a dashboard_hot_mover_entries insert into the existing
-- new-entrant loop so POST-05 alerts have something to evaluate.
-- ---------------------------------------------------------------------------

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
    insert into public.dashboard_hot_mover_entries (pokemon_card_image_id)
    values (v_card.pokemon_card_image_id);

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
    insert into public.dashboard_hot_mover_entries (pokemon_card_image_id)
    values (v_card.pokemon_card_image_id);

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

-- Entries log grows unbounded otherwise; new-entrant volume is small
-- (≤24/finalize run) but keep parity with the rest of the append-only
-- append-only-log retention policy documented in CLAUDE.md.
select cron.schedule(
  'dashboard-hot-mover-entries-prune',
  '40 1 * * *',
  $$ delete from public.dashboard_hot_mover_entries where entered_at < now() - interval '90 days' $$
);
