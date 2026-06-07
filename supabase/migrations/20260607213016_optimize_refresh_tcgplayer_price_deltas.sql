-- Rewrite refresh_tcgplayer_price_deltas() to use DISTINCT ON instead of a
-- SELECT DISTINCT + window function over the full snapshot table.
--
-- The old approach did:
--   SELECT DISTINCT pokemon_card_image_id, ingested_at FROM tcgplayer_price_snapshots
-- which triggers a full sequential scan + sort over 289k+ rows and reliably hits
-- the statement_timeout when called from finalize_listing_catalog_generation_bump().
--
-- The new approach uses DISTINCT ON with ORDER BY ... ingested_at DESC, which
-- satisfies the query via idx_tcgplayer_price_snapshots_card_ingested
-- (pokemon_card_image_id, sub_type_name, ingested_at DESC) with index-only scans.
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
    -- Latest snapshot per (card, finish) — uses idx_tcgplayer_price_snapshots_card_ingested.
    latest as (
      select distinct on (pokemon_card_image_id, sub_type_name)
        pokemon_card_image_id, sub_type_name, market_price_cents, ingested_at
      from public.tcgplayer_price_snapshots
      where pokemon_card_image_id is not null
        and market_price_cents is not null
      order by pokemon_card_image_id, sub_type_name, ingested_at desc
    ),
    -- Second-latest snapshot per (card, finish).
    prev as (
      select distinct on (s.pokemon_card_image_id, s.sub_type_name)
        s.pokemon_card_image_id, s.sub_type_name, s.market_price_cents
      from public.tcgplayer_price_snapshots s
      join latest l on l.pokemon_card_image_id = s.pokemon_card_image_id
                    and l.sub_type_name = s.sub_type_name
                    and s.ingested_at < l.ingested_at
      where s.market_price_cents is not null
      order by s.pokemon_card_image_id, s.sub_type_name, s.ingested_at desc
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

revoke execute on function public.refresh_tcgplayer_price_deltas() from public, anon, authenticated;
grant  execute on function public.refresh_tcgplayer_price_deltas() to service_role;
