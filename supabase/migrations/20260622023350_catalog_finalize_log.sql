-- Append-only log of every finalize_listing_catalog_generation_bump() call.
-- Gives a reliable audit trail of when hot movers ran and how many cards were
-- populated, independent of whether any price snapshots were written that run.
create table public.catalog_finalize_log (
  id               bigserial primary key,
  ran_at           timestamptz not null default now(),
  generation       bigint      not null,
  hot_mover_count  int         not null
);

alter table public.catalog_finalize_log enable row level security;

-- Operators need to read this for observability; no user writes.
create policy "authenticated read"
  on public.catalog_finalize_log
  for select
  to authenticated
  using (true);

-- Update finalize to log each run.
create or replace function public.finalize_listing_catalog_generation_bump()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_generation bigint;
  v_hot_count      int;
begin
  perform public.refresh_tcgplayer_price_deltas();

  lock table public.listing_catalog_meta in row exclusive mode;
  lock table public.dashboard_hot_movers in row exclusive mode;

  delete from public.dashboard_hot_movers;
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
    and v.card_number is not null
  limit 24;

  get diagnostics v_hot_count = row_count;

  update public.listing_catalog_meta
  set
    tcgcsv_catalog_generation = tcgcsv_catalog_generation + 1,
    tcgcsv_ingest_running = false,
    updated_at = now()
  where id = true
  returning tcgcsv_catalog_generation into v_new_generation;

  insert into public.catalog_finalize_log (generation, hot_mover_count)
  values (v_new_generation, v_hot_count);

  return v_new_generation;
end;
$$;
