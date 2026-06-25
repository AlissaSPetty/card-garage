-- Optimize refresh_tcgplayer_price_deltas() to use a single index scan.
--
-- The previous implementation used DISTINCT ON + a self-join to find the
-- latest and second-latest snapshot per (card, finish), reading
-- tcgplayer_price_snapshots twice. With ~500k rows this routinely exceeded
-- the 2-minute statement_timeout and blocked catalog finalize.
--
-- Replacement: one MATERIALIZED CTE assigns ROW_NUMBER() over
-- (pokemon_card_image_id, sub_type_name ORDER BY ingested_at DESC).
-- The existing idx_tcgplayer_price_snapshots_card_ingested index
-- (pokemon_card_image_id, sub_type_name, ingested_at DESC) covers this
-- partition+order exactly, so no sort step is needed. rn=1 is the latest
-- price, rn=2 is the previous price — same semantics, one table pass.
CREATE OR REPLACE FUNCTION public.refresh_tcgplayer_price_deltas()
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  SET statement_timeout TO '10min'
AS $$
begin
  update public.pokemon_card_images p
  set
    tcgplayer_delta_normal_cents             = deltas.d_normal,
    tcgplayer_delta_holo_cents               = deltas.d_holo,
    tcgplayer_delta_reverse_holo_cents       = deltas.d_rev,
    tcgplayer_card_max_abs_price_delta_cents = deltas.max_abs,
    tcgplayer_card_price_delta_sign          = deltas.delta_sign
  from (
    with
    -- Single scan: rank snapshots newest-first per (card, finish).
    -- MATERIALIZED prevents the planner from inlining and re-scanning.
    ranked as materialized (
      select
        pokemon_card_image_id,
        sub_type_name,
        market_price_cents,
        row_number() over (
          partition by pokemon_card_image_id, sub_type_name
          order by ingested_at desc
        ) as rn
      from public.tcgplayer_price_snapshots
      where pokemon_card_image_id is not null
        and market_price_cents is not null
    ),
    latest as (
      select pokemon_card_image_id, sub_type_name, market_price_cents
      from ranked where rn = 1
    ),
    prev as (
      select pokemon_card_image_id, sub_type_name, market_price_cents
      from ranked where rn = 2
    ),
    -- Per-finish deltas.
    finish_deltas as (
      select
        l.pokemon_card_image_id,
        case when l.sub_type_name in ('Normal', 'normal')
          then l.market_price_cents - p.market_price_cents end as d_normal,
        case when l.sub_type_name in ('Holofoil', 'Holo', 'holofoil')
          then l.market_price_cents - p.market_price_cents end as d_holo,
        case when l.sub_type_name in ('Reverse Holofoil', 'Reverse Holo', 'reverse holofoil')
          then l.market_price_cents - p.market_price_cents end as d_rev
      from latest l
      join prev p on p.pokemon_card_image_id = l.pokemon_card_image_id
                 and p.sub_type_name = l.sub_type_name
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
    with_agg as (
      select
        pokemon_card_image_id,
        d_normal, d_holo, d_rev,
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
        when coalesce(d_normal, d_holo, d_rev) > 0 then  1
        when coalesce(d_normal, d_holo, d_rev) < 0 then -1
        else 0
      end as delta_sign
    from with_agg
  ) deltas
  where p.id = deltas.pokemon_card_image_id
    and (
      p.tcgplayer_delta_normal_cents             is distinct from deltas.d_normal
      or p.tcgplayer_delta_holo_cents            is distinct from deltas.d_holo
      or p.tcgplayer_delta_reverse_holo_cents    is distinct from deltas.d_rev
      or p.tcgplayer_card_max_abs_price_delta_cents is distinct from deltas.max_abs
      or p.tcgplayer_card_price_delta_sign       is distinct from deltas.delta_sign
    );
end;
$$;
