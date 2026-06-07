-- Optimize refresh_tcgplayer_price_deltas() to skip rows where deltas are unchanged.
--
-- Problem: the function runs 4x/day and unconditionally UPDATEs all 250k rows in
-- pokemon_card_images even when the delta values are identical to what's already stored.
-- With change-only snapshot writes (migration 20260606130000), most cards will have
-- no new snapshot in a given ingest cycle, so their deltas cannot have changed.
-- Writing those rows anyway wastes Disk IO on pure no-op updates.
--
-- Fix: add a WHERE clause that compares the newly computed delta values against the
-- existing stored values and skips the UPDATE when nothing changed.
-- IS NOT DISTINCT FROM handles NULLs correctly (NULL = NULL is true here).
-- Cards with a genuine price change still get updated; stable cards are skipped.
--
-- Expected impact: on a typical ingest run where prices move for a small fraction
-- of the 250k catalog, the UPDATE touches only those cards instead of all 250k.

begin;

create or replace function public.refresh_tcgplayer_price_deltas()
returns void
language plpgsql
security definer
set search_path = public
as $$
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
    -- Two most recent distinct ingested_at timestamps per card.
    -- With change-only writes, these are the last two times the price actually moved.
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
    curr as (
      select s.pokemon_card_image_id, s.sub_type_name, s.market_price_cents
      from public.tcgplayer_price_snapshots s
      join latest_t lt
        on lt.pokemon_card_image_id = s.pokemon_card_image_id
        and s.ingested_at = lt.t
    ),
    prev as (
      select s.pokemon_card_image_id, s.sub_type_name, s.market_price_cents
      from public.tcgplayer_price_snapshots s
      join prev_t pt
        on pt.pokemon_card_image_id = s.pokemon_card_image_id
        and s.ingested_at = pt.t
    ),
    finish_deltas as (
      select
        c.pokemon_card_image_id,
        case
          when c.sub_type_name in ('Normal', 'normal')
            and p.market_price_cents is not null
            and c.market_price_cents is not null
          then c.market_price_cents - p.market_price_cents
        end as d_normal,
        case
          when c.sub_type_name in ('Holofoil', 'Holo', 'holofoil')
            and p.market_price_cents is not null
            and c.market_price_cents is not null
          then c.market_price_cents - p.market_price_cents
        end as d_holo,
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
        when coalesce(d_normal, d_holo, d_rev) > 0 then  1
        when coalesce(d_normal, d_holo, d_rev) < 0 then -1
        else 0
      end as delta_sign
    from with_agg
  ) deltas
  where p.id = deltas.pokemon_card_image_id
    -- Skip the UPDATE entirely when all five delta columns are already correct.
    -- IS NOT DISTINCT FROM treats NULL = NULL as equal, so null deltas on
    -- cards with no snapshot history are also skipped correctly.
    and (
      p.tcgplayer_delta_normal_cents             is distinct from deltas.d_normal
      or p.tcgplayer_delta_holo_cents            is distinct from deltas.d_holo
      or p.tcgplayer_delta_reverse_holo_cents    is distinct from deltas.d_rev
      or p.tcgplayer_card_max_abs_price_delta_cents is distinct from deltas.max_abs
      or p.tcgplayer_card_price_delta_sign       is distinct from deltas.delta_sign
    );
end;
$$;

comment on function public.refresh_tcgplayer_price_deltas() is
  'Recomputes TCGplayer price delta columns from tcgplayer_price_snapshots and writes '
  'them to pokemon_card_images. Only updates rows where at least one delta value changed, '
  'skipping the majority of the catalog on runs where few prices moved.';

commit;
