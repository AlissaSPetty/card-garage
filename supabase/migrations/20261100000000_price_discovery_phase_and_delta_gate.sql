-- New-release price discovery, PR 3 (plan: docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md,
-- "Definitions and the window constants" + "B.4 Hot 24, price deltas").
--
-- 1) Phase helpers — the SQL copy of the three-copy price-discovery rule.
--      TS frontend: listing-admin/src/priceDiscovery.ts
--      Edge (Deno): supabase/functions/_shared/listing/price_discovery.ts
--      SQL:         the five functions below
--    All three are pinned to __tests__/fixtures/priceDiscoveryCases.json (TS by
--    __tests__/listingPipeline/priceDiscoveryParity.test.ts, SQL by
--    __tests__/integration/priceDiscovery.integration.test.ts). Change all three
--    and the fixture together, or none.
--
--    Day N = p_as_of - p_release in whole calendar days (day 0 = release day);
--    callers pass current_date (UTC on Supabase). p_as_of is explicit so the
--    functions stay IMMUTABLE and fixture-testable. The release date is simply
--    pokemon_card_images.set_release_date: trg_apply_set_release_date_override
--    (20261024000000) already applies the override to that column. "Sealed" is
--    the caller's boolean (blank card_number); it only picks the window length.
--
--    language sql immutable parallel safe, SECURITY INVOKER, reads no table —
--    so invariant #9 does not apply; same posture as
--    low_value_price_threshold_cents() (20260930000000).
--
-- 2) refresh_tcgplayer_price_deltas(): launch-week delta gate (B.4). See the
--    comment block above the function.

-- 1) Phase helpers ------------------------------------------------------------

create or replace function public.price_discovery_launch_week_last_day()
returns int
language sql
immutable
parallel safe
as $fn$
  select 7;
$fn$;

comment on function public.price_discovery_launch_week_last_day() is
  'Last day (inclusive) of a release''s launch week; day 0 = release day. Mirrors '
  'LAUNCH_WEEK_LAST_DAY in listing-admin/src/priceDiscovery.ts and '
  'supabase/functions/_shared/listing/price_discovery.ts -- keep all three in sync '
  '(fixture: __tests__/fixtures/priceDiscoveryCases.json). See 20261100000000.';

create or replace function public.price_discovery_window_days(p_is_sealed boolean)
returns int
language sql
immutable
parallel safe
as $fn$
  select case when coalesce(p_is_sealed, false) then 45 else 60 end;
$fn$;

comment on function public.price_discovery_window_days(boolean) is
  'Price-discovery window length in days: 45 for sealed (p_is_sealed true), 60 for '
  'singles. Mirrors PRICE_DISCOVERY_SEALED_DAYS / PRICE_DISCOVERY_SINGLES_DAYS in the '
  'frontend + Edge priceDiscovery modules -- keep all three in sync. See 20261100000000.';

create or replace function public.price_discovery_day(p_release date, p_as_of date)
returns int
language sql
immutable
parallel safe
as $fn$
  select p_as_of - p_release;
$fn$;

comment on function public.price_discovery_day(date, date) is
  'Day N since release: p_as_of - p_release in whole calendar days (day 0 = release '
  'day, negative = presale). NULL when either argument is NULL. Callers pass '
  'current_date. Three-copy sync with priceDiscoveryDay() (frontend + Edge). '
  'See 20261100000000.';

create or replace function public.price_discovery_phase(
  p_release date,
  p_is_sealed boolean,
  p_as_of date
)
returns text
language sql
immutable
parallel safe
as $fn$
  select case
    when p_release is null or p_as_of is null then null
    when public.price_discovery_day(p_release, p_as_of) < 0 then 'presale'
    when public.price_discovery_day(p_release, p_as_of)
         <= public.price_discovery_launch_week_last_day() then 'launch_week'
    when public.price_discovery_day(p_release, p_as_of)
         < public.price_discovery_window_days(p_is_sealed) then 'discovery'
    else 'settled'
  end;
$fn$;

comment on function public.price_discovery_phase(date, boolean, date) is
  'Price-discovery phase: presale (N<0) | launch_week (0..7) | discovery (8..59 '
  'singles / 8..44 sealed) | settled; NULL when there is no release date. '
  '"In launch week" = presale or launch_week. Three-copy sync with '
  'priceDiscoveryPhase() (frontend + Edge). See 20261100000000.';

grant execute on function public.price_discovery_launch_week_last_day()
  to anon, authenticated, service_role;
grant execute on function public.price_discovery_window_days(boolean)
  to anon, authenticated, service_role;
grant execute on function public.price_discovery_day(date, date)
  to anon, authenticated, service_role;
grant execute on function public.price_discovery_phase(date, boolean, date)
  to anon, authenticated, service_role;

-- 2) refresh_tcgplayer_price_deltas(): launch-week delta gate -----------------
-- Restated verbatim from 20261070000000_catalog_freeze_recovery_delta_guard.sql
-- (the current live definition) with these changes and NO others:
--   * `pairs` joins pokemon_card_images c on the card id;
--   * `pairs` computes old_in_launch_week: the pair's OLDER snapshot leg was
--     ingested before (set_release_date + 8)::timestamptz — a presale or
--     launch-week price;
--   * the three per-finish CASE arms are gated on
--     `not spans_freeze and not old_in_launch_week`.
-- max_abs and delta_sign are derived from the per-finish deltas, so they follow.
--
-- Why: a launch-week move (week-1 prices run 2-5x settled; presale anchors fall
-- by multiples) is launch decay, not market movement. Gating here keeps it out
-- of every consumer at once: the delta chips, Hot 24 / hot sealed movers,
-- dashboard_hot_mover_entries (hot_mover_enter alerts) and the priority-99
-- enqueue in finalize_listing_catalog_generation_bump() — without restating
-- either ~160-line finalize overload (the same argument as the freeze guard).
-- A gated pair yields NULL (withholding a claim), never 0, and the row survives
-- so the UPDATE clears any stale delta. Self-limiting with no time constant:
-- snapshots are change-only, so deltas resume once a card has two snapshots
-- dated >= day 8. Independent of spans_freeze; either predicate NULLs the pair.
-- `ranked` is unchanged and still MATERIALIZED; the new join is by primary key.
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
        ingested_at,
        row_number() over (
          partition by pokemon_card_image_id, sub_type_name
          order by ingested_at desc
        ) as rn
      from public.tcgplayer_price_snapshots
      where pokemon_card_image_id is not null
        and market_price_cents is not null
    ),
    latest as (
      select pokemon_card_image_id, sub_type_name, market_price_cents, ingested_at
      from ranked where rn = 1
    ),
    prev as (
      select pokemon_card_image_id, sub_type_name, market_price_cents, ingested_at
      from ranked where rn = 2
    ),
    -- Cards belonging to a set that recovered from a catalog freeze.
    -- Aggregated by card id so a duplicated card_set cannot fan out the join.
    frozen_cards as (
      select c.id as pokemon_card_image_id, max(r.recovered_on) as recovered_on
      from public.catalog_group_freeze_recovery r
      join public.pokemon_card_images c on c.card_set = r.card_set
      group by c.id
    ),
    -- One row per (card, finish) with the freeze verdict attached.
    -- spans_freeze is never NULL: the first conjunct is false when there is no
    -- marker row, and `false and null` is false.
    -- old_in_launch_week (20261100000000): the pair's OLD leg was ingested before
    -- release day + 8, i.e. it is a presale or launch-week price (covers presale
    -- too: a future release puts every leg before release + 8). NULL release =>
    -- false (no phase, nothing changes).
    pairs as (
      select
        l.pokemon_card_image_id,
        l.sub_type_name,
        l.market_price_cents as new_cents,
        p.market_price_cents as old_cents,
        (
          f.recovered_on is not null
          and p.ingested_at::date <  f.recovered_on
          and l.ingested_at::date >= f.recovered_on
        ) as spans_freeze,
        (
          c.set_release_date is not null
          and p.ingested_at < (c.set_release_date + 8)::timestamptz
        ) as old_in_launch_week
      from latest l
      join prev p on p.pokemon_card_image_id = l.pokemon_card_image_id
                 and p.sub_type_name = l.sub_type_name
      left join frozen_cards f on f.pokemon_card_image_id = l.pokemon_card_image_id
      join public.pokemon_card_images c on c.id = l.pokemon_card_image_id
    ),
    -- Per-finish deltas. A freeze-spanning pair yields NULL rather than being
    -- filtered out: the row must survive so the UPDATE below CLEARS the stale
    -- pre-freeze delta instead of leaving it in place.
    finish_deltas as (
      select
        pokemon_card_image_id,
        case when not spans_freeze and not old_in_launch_week and sub_type_name in ('Normal', 'normal')
          then new_cents - old_cents end as d_normal,
        case when not spans_freeze and not old_in_launch_week and sub_type_name in ('Holofoil', 'Holo', 'holofoil')
          then new_cents - old_cents end as d_holo,
        case when not spans_freeze and not old_in_launch_week and sub_type_name in ('Reverse Holofoil', 'Reverse Holo', 'reverse holofoil')
          then new_cents - old_cents end as d_rev
      from pairs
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

-- Re-assert the internal-only posture (invariant #9; last set explicitly in
-- 20260607213016 — CREATE OR REPLACE preserves it, this is belt-and-braces).
revoke execute on function public.refresh_tcgplayer_price_deltas() from public, anon, authenticated;
grant  execute on function public.refresh_tcgplayer_price_deltas() to service_role;
