-- Price-discovery PR 4 (docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md, B.5): pause
-- sold-threshold and graded price alerts while a card is in presale or launch
-- week (release day 0-7, whole UTC days via price_discovery_phase(),
-- 20261100000000).
--
-- Why: week-1 sales run 2-5x the settled price and presale anchors fall by
-- multiples, so an alert evaluated in launch week fires on launch decay, not
-- on the market the user set a threshold against.
--
-- PAUSED, NOT DROPPED (operator decision 4.2, 2026-12-03). These are
-- predicates on the evaluators only: no alert row is deleted or modified, and
-- alert creation is not blocked. An alert whose condition still holds on day 8
-- fires then, PROVIDED the evaluator's existing re-fire gate is met — a
-- market_sold_comp_snapshots row (sold) / a graded price_changed_at (graded)
-- newer than coalesce(last_triggered_at, created_at). Both are change-only
-- writes, so an alert created AFTER its card's last value change still waits
-- for the next change, exactly as before this migration.
--
-- Graded alerts pause too (operator decision 4.1). due_hot_mover_alerts() is
-- deliberately untouched: 20261100000000's delta gate already keeps
-- launch-week cards out of dashboard_hot_mover_entries.
--
-- NULL release date => NULL phase => alerts fire as before. The predicate is
-- `coalesce(phase, '') not in (...)` because `not (phase in (...))` is NULL
-- for a NULL phase and would wrongly suppress every undated card.
--
-- Both functions are restated VERBATIM from their latest definitions with the
-- single predicate (+ comment) added and NO other change:
--   * due_sold_threshold_alerts() — 20261086000000_sold_comp_corroboration.sql
--   * due_graded_sold_alerts()    — 20260725000000_graded_alerts.sql
-- Same RETURNS TABLE shape, language sql stable, SECURITY INVOKER (no
-- search_path set) as the sources; grants/revokes re-asserted exactly as the
-- source migrations set them. Neither is SECURITY DEFINER, so invariant #9's
-- definer revoke rule does not apply beyond what the sources already did.

-- ----- 1. due_sold_threshold_alerts(): launch-week pause --------------------

create or replace function public.due_sold_threshold_alerts()
returns table (
  alert_id uuid,
  user_id uuid,
  pokemon_card_image_id uuid,
  card_type public.market_rss_card_type,
  alert_kind text,
  threshold_cents int,
  card_name text,
  average_price_cents int,
  sample_size int,
  source text
)
language sql
stable
as $$
  select
    a.id,
    a.user_id,
    a.pokemon_card_image_id,
    a.card_type,
    a.alert_kind,
    a.threshold_cents,
    c.name,
    msc.average_price_cents,
    msc.sample_size,
    msc.source
  from public.alert_subscriptions a
  join public.market_sold_comps msc
    on msc.pokemon_card_image_id = a.pokemon_card_image_id
   and msc.card_type = a.card_type
  join public.pokemon_card_images c
    on c.id = a.pokemon_card_image_id
  where msc.average_price_cents is not null
    -- `is distinct from 0` (was `> 0`, 20261050000000) — see the deal-finder
    -- note above: NULL means "no count from this source", not "no sales".
    and msc.sample_size is distinct from 0
    -- Only real sold sources — an asking-price estimate must never trigger a
    -- "sold" alert. Mirrors REAL_SOLD_SOURCES in soldCompSource.ts (20261021000000).
    and public.is_real_sold_source(msc.source)
    -- Nor a comp that DISAGREES with its own finish's TCGplayer market
    -- (20261086000000, sold-source-corroboration Part 1; replaces the retired
    -- cheap-inflated PPT gate of 20261074000000). near / cant_tell still fire.
    -- EXCEPT observed comps (our own qty_delta sales): operator decision
    -- 2026-12-01 -- they still fire when uncorroborated. Mirrors
    -- uncorroboratedDemotes() in listing-admin/src/soldCompSource.ts.
    -- sold_comp_corroboration() never returns NULL, so `<>` is NULL-safe;
    -- is_real_sold_source() above already excludes a NULL source.
    and (
      msc.source = 'observed'
      or public.sold_comp_corroboration(
           msc.average_price_cents, c.tcgplayer_prices_by_finish, a.card_type::text
         ) <> 'uncorroborated'
    )
    -- Launch-week pause (20261103000000, price-discovery PR 4): no alert fires
    -- while the card is in presale or launch week (release day 0-7). A PAUSE,
    -- not a drop: the alert row is untouched and is evaluated again on day 8.
    -- coalesce() keeps a card with no release date (NULL phase) firing --
    -- `not (phase in (...))` would be NULL there and wrongly suppress it.
    and coalesce(
          public.price_discovery_phase(
            c.set_release_date,
            (c.card_number is null or btrim(c.card_number) = ''),
            current_date
          ),
          ''
        ) not in ('presale', 'launch_week')
    and (
      (a.alert_kind = 'sold_above' and msc.average_price_cents >= a.threshold_cents)
      or (a.alert_kind = 'sold_below' and msc.average_price_cents <= a.threshold_cents)
    )
    and (a.last_triggered_at is null or a.last_triggered_at < now() - interval '24 hours')
    and exists (
      select 1 from public.market_sold_comp_snapshots s
      where s.pokemon_card_image_id = a.pokemon_card_image_id
        and s.card_type = a.card_type
        and s.ingested_at > coalesce(a.last_triggered_at, a.created_at)
    );
$$;

grant execute on function public.due_sold_threshold_alerts() to service_role;

-- ----- 2. due_graded_sold_alerts(): launch-week pause -----------------------

create or replace function public.due_graded_sold_alerts()
returns table (
  alert_id uuid,
  user_id uuid,
  pokemon_card_image_id uuid,
  grading_company text,
  grade text,
  alert_kind text,
  threshold_cents int,
  card_name text,
  current_price_cents int,
  sale_count int
)
language sql
stable
as $$
  select
    a.id,
    a.user_id,
    a.pokemon_card_image_id,
    a.grading_company,
    a.grade,
    a.alert_kind,
    a.threshold_cents,
    c.name,
    v.current_price_cents,
    g.sale_count
  from public.alert_subscriptions a
  join public.graded_card_sold_summaries g
    on g.pokemon_card_image_id = a.pokemon_card_image_id
   and g.grading_company = a.grading_company
   and g.grade = a.grade
  join public.pokemon_card_images c
    on c.id = a.pokemon_card_image_id
  cross join lateral (
    select coalesce(g.smart_price_cents, g.median_price_cents, g.average_price_cents)
      as current_price_cents
  ) v
  where a.alert_kind in ('graded_sold_above', 'graded_sold_below')
    and v.current_price_cents is not null
    and (
      (a.alert_kind = 'graded_sold_above' and v.current_price_cents >= a.threshold_cents)
      or (a.alert_kind = 'graded_sold_below' and v.current_price_cents <= a.threshold_cents)
    )
    -- Launch-week pause (20261103000000, price-discovery PR 4; operator
    -- decision 4.1: graded pauses too). Graded rows are singles, so is_sealed
    -- is false. A PAUSE, not a drop: evaluated again on day 8. coalesce()
    -- keeps a card with no release date (NULL phase) firing.
    and coalesce(
          public.price_discovery_phase(c.set_release_date, false, current_date),
          ''
        ) not in ('presale', 'launch_week')
    and (a.last_triggered_at is null or a.last_triggered_at < now() - interval '24 hours')
    -- Re-fire gate: the summary's display price must have actually moved since
    -- the alert last fired — a PPT re-check that lands the same price bumps
    -- updated_at but not price_changed_at, and must not re-fire.
    and g.price_changed_at > coalesce(a.last_triggered_at, a.created_at);
$$;

grant execute on function public.due_graded_sold_alerts() to service_role;
revoke execute on function public.due_graded_sold_alerts() from public;
revoke execute on function public.due_graded_sold_alerts() from anon;
revoke execute on function public.due_graded_sold_alerts() from authenticated;
