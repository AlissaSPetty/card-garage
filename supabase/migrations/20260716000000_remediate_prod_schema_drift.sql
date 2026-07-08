-- Remediate prod schema drift flagged by the schema-drift CI tripwire, which
-- has been failing every push to main. `supabase db diff --linked` (2026-07-08)
-- showed the linked database differing from committed migrations in three ways:
--
-- 1. public.catalog_finalize_log still exists in prod. Migrations dropped it in
--    20260622030000_ingest_run_log (replaced by ingest_run_log), but prod kept a
--    copy that the broken finalize overloads (20260625032203 / 20260625040000)
--    wrote to until 20260626032200 repointed them at ingest_run_log. Verified
--    before writing this migration: 12 rows, newest 2026-06-25 — all from that
--    broken window, nothing has touched it since. It also carried full
--    anon/authenticated write grants (pre-hardening defaults). Drop it for real;
--    ingest_run_log is the record now and its 30-day prune would have discarded
--    equivalent rows already, so no row copy is worth doing.
--
-- 2. insert_tcgplayer_snapshots_if_changed() and
--    prune_tcgplayer_price_snapshots() have prod bodies that are logically
--    identical to 20260606130000 / 20260606120000 but with the in-body SQL
--    comments stripped (an out-of-band apply of generated SQL at some point).
--    pg_get_functiondef() compares body text verbatim, so the diff flags them
--    forever. Re-assert the canonical commented definitions so shadow and prod
--    share one body text. Existing execute grants survive CREATE OR REPLACE.
--
-- 3. Four views (admin_sold_comp_outliers, admin_sold_source_summary,
--    pokemon_card_images_with_market_activity, pokemon_sealed_products_browse)
--    appear in the diff despite being semantically identical to their latest
--    migrations (verified column-by-column; prod also still has
--    security_invoker=true where the migrations set it). Whatever subtle
--    difference the diff engine sees, dropping and recreating each view from a
--    single canonical text on BOTH sides guarantees convergence. DROP VIEW
--    removes grants and comments, so both are re-issued below. The sealed
--    browse view is recreated with an explicit column list instead of the
--    original pci.* so its expansion can never depend on either database's
--    physical column order.
--
-- No semantic change to any surviving object. Invariants unaffected.

begin;

-- ── 1. Drop the resurrected catalog_finalize_log ──────────────────────────────

drop table if exists public.catalog_finalize_log;

-- ── 2. Re-assert canonical function bodies ───────────────────────────────────

-- Canonical text from 20260606130000_price_snapshot_change_only.sql.
create or replace function public.insert_tcgplayer_snapshots_if_changed(
  p_snapshots jsonb   -- array of snapshot objects (matches TcgplayerSnapshotInsert)
)
returns int           -- number of rows actually inserted
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inserted int;
begin
  insert into public.tcgplayer_price_snapshots (
    pokemon_card_image_id,
    tcgplayer_product_id,
    sub_type_name,
    market_price_cents,
    low_price_cents,
    high_price_cents,
    direct_low_price_cents,
    ingested_at
  )
  select
    nullif(n.pokemon_card_image_id, '')::uuid,
    n.tcgplayer_product_id::bigint,
    n.sub_type_name,
    n.market_price_cents::int,
    n.low_price_cents::int,
    n.high_price_cents::int,
    n.direct_low_price_cents::int,
    n.ingested_at::timestamptz
  from jsonb_to_recordset(p_snapshots) as n(
    pokemon_card_image_id  text,
    tcgplayer_product_id   bigint,
    sub_type_name          text,
    market_price_cents     int,
    low_price_cents        int,
    high_price_cents       int,
    direct_low_price_cents int,
    ingested_at            text
  )
  -- For each incoming row, look up the most recent stored price for that product+finish.
  -- Uses idx_tcgplayer_price_snapshots_product_ingested (index seek, not seq scan).
  left join lateral (
    select market_price_cents as last_price
    from   public.tcgplayer_price_snapshots s
    where  s.tcgplayer_product_id = n.tcgplayer_product_id::bigint
      and  s.sub_type_name        = n.sub_type_name
    order by s.ingested_at desc
    limit 1
  ) last_snap on true
  -- Insert only when the price has changed (or there is no prior row).
  where last_snap.last_price is distinct from n.market_price_cents::int;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

-- Canonical text from 20260606120000_prune_tcgplayer_price_snapshots.sql.
create or replace function public.prune_tcgplayer_price_snapshots(
  p_recent_hours int default 48
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint;
  v_cutoff  timestamptz;
begin
  v_cutoff := now() - (p_recent_hours || ' hours')::interval;

  -- For data older than the recent window, delete all rows that are NOT the
  -- first snapshot for their (product, finish, calendar day). Keeping the
  -- earliest row per day preserves one daily price point for trend charting.
  delete from public.tcgplayer_price_snapshots
  where id in (
    select id
    from (
      select
        id,
        row_number() over (
          partition by
            tcgplayer_product_id,
            sub_type_name,
            date_trunc('day', ingested_at at time zone 'UTC')
          order by ingested_at asc   -- keep the earliest snapshot of each day
        ) as rn
      from public.tcgplayer_price_snapshots
      where ingested_at < v_cutoff   -- only touch data outside the recent window
    ) ranked
    where rn > 1                     -- delete duplicates within the same day
  );

  get diagnostics v_deleted = row_count;

  raise notice
    'prune_tcgplayer_price_snapshots: deleted % intraday duplicate rows (recent window: last %h)',
    v_deleted, p_recent_hours;

  return v_deleted;
end;
$$;

-- ── 3. Recreate the four flagged views from canonical text ───────────────────

-- admin_sold_comp_outliers — canonical text from 20260702130000. No
-- security_invoker (matches prod and shadow); operator gate in the predicate
-- (invariant #8).
drop view if exists public.admin_sold_comp_outliers;

create view public.admin_sold_comp_outliers as
select
  msc.pokemon_card_image_id,
  pci.name                                                        as card_name,
  msc.card_type,
  coalesce(msc.source, 'legacy')                                  as source,
  msc.sample_size,
  msc.average_price_cents,
  pci.tcgplayer_price_cents,
  round(
    msc.average_price_cents::numeric / nullif(pci.tcgplayer_price_cents, 0), 2
  )                                                               as price_ratio,
  msc.updated_at
from public.market_sold_comps      msc
join public.pokemon_card_images    pci
  on pci.id = msc.pokemon_card_image_id
where
  msc.average_price_cents   is not null
  and pci.tcgplayer_price_cents is not null
  and pci.tcgplayer_price_cents  > 0
  and not public.sold_comp_ratio_ok(msc.average_price_cents, pci.tcgplayer_price_cents)
  and (select public.is_operator())
order by
  abs(msc.average_price_cents::numeric / pci.tcgplayer_price_cents - 1) desc;

grant select on public.admin_sold_comp_outliers to authenticated;

-- admin_sold_source_summary — canonical text from 20260702120000. Grouped, so
-- non-operators see zero rows.
drop view if exists public.admin_sold_source_summary;

create view public.admin_sold_source_summary as
select
  coalesce(source, 'legacy')                                              as source,
  count(*)::int                                                           as total,
  count(*) filter (where updated_at > now() - interval '7 days')::int    as fresh_7d,
  count(*) filter (
    where updated_at between now() - interval '21 days'
                         and now() - interval '7 days'
  )::int                                                                  as aging_21d,
  count(*) filter (where updated_at < now() - interval '21 days')::int   as stale_21d,
  max(updated_at)                                                         as most_recent_updated_at
from public.market_sold_comps
where (select public.is_operator())
group by coalesce(source, 'legacy')
order by total desc;

grant select on public.admin_sold_source_summary to authenticated;

-- pokemon_card_images_with_market_activity — canonical text from
-- 20260601110000, security_invoker preserved.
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
  p.last_market_comp_at,
  p.last_sold_comp_at,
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
  'pokemon_card_images + market columns. TCGplayer and comp timestamp columns are materialized on the base table. eBay delta (card_max_*) computed live from market_rss_cards.';

grant select on public.pokemon_card_images_with_market_activity to authenticated;

-- pokemon_sealed_products_browse — same shape as 20260708000000 but with the
-- pci.* expanded explicitly so the view definition can never depend on the
-- physical column order of pokemon_card_images. security_invoker preserved.
drop view if exists public.pokemon_sealed_products_browse;

create view public.pokemon_sealed_products_browse
with (security_invoker = true) as
select
  pci.id,
  pci.name,
  pci.image_url,
  pci.holo_image_url,
  pci.reverse_holo_image_url,
  pci.card_set,
  pci.details,
  pci.rarity,
  pci.evolves_from,
  pci.artist,
  pci.card_number,
  pci.created_at,
  pci.updated_at,
  pci.series,
  pci.set_release_date,
  pci.tcgplayer_product_id,
  pci.tcgplayer_price_cents,
  pci.tcgplayer_prices_by_finish,
  pci.tcgplayer_delta_normal_cents,
  pci.tcgplayer_delta_holo_cents,
  pci.tcgplayer_delta_reverse_holo_cents,
  pci.tcgplayer_card_max_abs_price_delta_cents,
  pci.tcgplayer_card_price_delta_sign,
  pci.last_sold_comp_at,
  pci.last_market_comp_at,
  pci.retail_price_cents,
  public.sealed_product_category(pci.name) as category
from public.pokemon_card_images pci
where (pci.card_number is null or trim(pci.card_number) = '')
  and not (
    pci.name ~* '\y(case|display)\y'
    and pci.name !~* 'case file|pencil case|on the case'
  );

grant select on public.pokemon_sealed_products_browse to authenticated;

comment on view public.pokemon_sealed_products_browse is
  'Paginated sealed-product browse source for the sealed dashboard tabs (Hot Movers / Newest Release, 25/page). Unlike dashboard_hot_sealed_movers(_by_category), not capped at 25 rows.';

commit;
