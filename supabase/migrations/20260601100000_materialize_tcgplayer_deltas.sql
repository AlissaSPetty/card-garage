-- Materialize TCGplayer price delta columns onto pokemon_card_images so the view
-- no longer computes them per-row via a heavy lateral CTE. Values are refreshed
-- once after each full catalog ingest via refresh_tcgplayer_price_deltas().

begin;

-- 1. Add materialized delta columns to the base table.
alter table public.pokemon_card_images
  add column if not exists tcgplayer_delta_normal_cents integer,
  add column if not exists tcgplayer_delta_holo_cents integer,
  add column if not exists tcgplayer_delta_reverse_holo_cents integer,
  add column if not exists tcgplayer_card_max_abs_price_delta_cents integer,
  add column if not exists tcgplayer_card_price_delta_sign smallint;

-- 2. Index for the default homepage sort (unfiltered, ORDER BY tcgplayer_card_max_abs_price_delta_cents DESC).
--    Without this, Postgres does a full sequential scan + sort even with the column materialized.
create index if not exists idx_pokemon_card_images_tcg_delta_desc
  on public.pokemon_card_images (tcgplayer_card_max_abs_price_delta_cents desc nulls last);

-- 3. Function to recompute and store delta columns for all cards.
--    Called once after each full catalog ingest completes.
create or replace function public.refresh_tcgplayer_price_deltas()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.pokemon_card_images p
  set
    tcgplayer_delta_normal_cents       = deltas.d_normal,
    tcgplayer_delta_holo_cents         = deltas.d_holo,
    tcgplayer_delta_reverse_holo_cents = deltas.d_rev,
    tcgplayer_card_max_abs_price_delta_cents = deltas.max_abs,
    tcgplayer_card_price_delta_sign    = deltas.delta_sign
  from (
    with
    -- Two most recent distinct ingest timestamps per card.
    ranked_times as (
      select
        pokemon_card_image_id,
        ingested_at,
        row_number() over (
          partition by pokemon_card_image_id
          order by ingested_at desc
        ) as rn
      from (
        select distinct pokemon_card_image_id, ingested_at
        from public.tcgplayer_price_snapshots
        where pokemon_card_image_id is not null
      ) t
    ),
    latest_t as (
      select pokemon_card_image_id, ingested_at as t
      from ranked_times where rn = 1
    ),
    prev_t as (
      select pokemon_card_image_id, ingested_at as t
      from ranked_times where rn = 2
    ),
    -- Current prices per finish.
    curr as (
      select
        s.pokemon_card_image_id,
        s.sub_type_name,
        s.market_price_cents
      from public.tcgplayer_price_snapshots s
      join latest_t lt on lt.pokemon_card_image_id = s.pokemon_card_image_id
        and s.ingested_at = lt.t
    ),
    -- Previous prices per finish.
    prev as (
      select
        s.pokemon_card_image_id,
        s.sub_type_name,
        s.market_price_cents
      from public.tcgplayer_price_snapshots s
      join prev_t pt on pt.pokemon_card_image_id = s.pokemon_card_image_id
        and s.ingested_at = pt.t
    ),
    -- Per-card deltas for each finish.
    finish_deltas as (
      select
        c.pokemon_card_image_id,
        -- Normal
        case
          when c.sub_type_name in ('Normal', 'normal')
            and p.market_price_cents is not null
            and c.market_price_cents is not null
          then c.market_price_cents - p.market_price_cents
        end as d_normal,
        -- Holo
        case
          when c.sub_type_name in ('Holofoil', 'Holo', 'holofoil')
            and p.market_price_cents is not null
            and c.market_price_cents is not null
          then c.market_price_cents - p.market_price_cents
        end as d_holo,
        -- Reverse Holo
        case
          when c.sub_type_name in ('Reverse Holofoil', 'Reverse Holo', 'reverse holofoil')
            and p.market_price_cents is not null
            and c.market_price_cents is not null
          then c.market_price_cents - p.market_price_cents
        end as d_rev
      from curr c
      left join prev p
        on p.pokemon_card_image_id = c.pokemon_card_image_id
        and p.sub_type_name = c.sub_type_name
    ),
    -- Aggregate to one row per card.
    per_card as (
      select
        pokemon_card_image_id,
        max(d_normal) as d_normal,
        max(d_holo)   as d_holo,
        max(d_rev)    as d_rev
      from finish_deltas
      group by pokemon_card_image_id
    ),
    -- Derive max_abs and sign from the per-card aggregates.
    with_agg as (
      select
        pokemon_card_image_id,
        d_normal,
        d_holo,
        d_rev,
        (
          select max(abs(x))
          from (values (d_normal), (d_holo), (d_rev)) as t(x)
          where x is not null
        ) as max_abs
      from per_card
    )
    select
      pokemon_card_image_id,
      d_normal,
      d_holo,
      d_rev,
      max_abs,
      case
        when max_abs is null then null
        when coalesce(d_normal, d_holo, d_rev) > 0 then 1
        when coalesce(d_normal, d_holo, d_rev) < 0 then -1
        else 0
      end as delta_sign
    from with_agg
  ) deltas
  where p.id = deltas.pokemon_card_image_id;
end;
$$;

-- Only service_role should invoke this directly.
revoke execute on function public.refresh_tcgplayer_price_deltas() from public, anon, authenticated;
grant  execute on function public.refresh_tcgplayer_price_deltas() to service_role;

-- 4. Backfill existing rows.
select public.refresh_tcgplayer_price_deltas();

-- 5. Recreate the view: replace the tcg lateral CTE with direct column reads.
drop view if exists public.pokemon_card_images_with_market_activity;

create view public.pokemon_card_images_with_market_activity
with (security_invoker = true) as
select
  p.id,
  p.tcgplayer_product_id,
  p.tcgplayer_price_cents,
  p.tcgplayer_prices_by_finish,
  p.name,
  p.image_url,
  p.holo_image_url,
  p.reverse_holo_image_url,
  p.series,
  p.card_set,
  p.details,
  p.rarity,
  p.evolves_from,
  p.artist,
  p.card_number,
  p.set_release_date,
  p.created_at,
  p.updated_at,
  (
    select max(m.updated_at)
    from public.market_rss_cards m
    where m.pokemon_card_image_id = p.id
  ) as last_market_comp_at,
  (
    select max(s.updated_at)
    from public.market_sold_comps s
    where s.pokemon_card_image_id = p.id
  ) as last_sold_comp_at,
  d.card_max_abs_price_delta_cents,
  d.card_price_delta_sign,
  p.tcgplayer_card_max_abs_price_delta_cents,
  p.tcgplayer_card_price_delta_sign,
  p.tcgplayer_delta_normal_cents,
  p.tcgplayer_delta_holo_cents,
  p.tcgplayer_delta_reverse_holo_cents,
  nullif(
    regexp_replace(
      split_part(btrim(coalesce(p.card_number, '')), '/', 1),
      '[^0-9]',
      '',
      'g'
    ),
    ''
  )::bigint as card_number_sort_primary,
  nullif(
    regexp_replace(
      split_part(btrim(coalesce(p.card_number, '')), '/', 2),
      '[^0-9]',
      '',
      'g'
    ),
    ''
  )::bigint as card_number_sort_secondary
from public.pokemon_card_images p
left join lateral (
  select
    t.abs_d as card_max_abs_price_delta_cents,
    case
      when t.signed_d > 0 then 1
      when t.signed_d < 0 then -1
      else 0
    end as card_price_delta_sign
  from (
    select
      abs(
        coalesce(m.average_price_cents, 0) - coalesce(m.previous_average_price_cents, 0)
      ) as abs_d,
      coalesce(m.average_price_cents, 0) - coalesce(m.previous_average_price_cents, 0)
        as signed_d
    from public.market_rss_cards m
    where m.pokemon_card_image_id = p.id
    order by abs_d desc nulls last
    limit 1
  ) t
) d on true;

comment on view public.pokemon_card_images_with_market_activity is
  'pokemon_card_images + market columns. TCGplayer delta columns (tcgplayer_delta_*, tcgplayer_card_*) are materialized on the base table and refreshed after each catalog ingest. eBay delta (card_max_*) computed live from market_rss_cards.';

grant select on public.pokemon_card_images_with_market_activity to authenticated;

commit;
