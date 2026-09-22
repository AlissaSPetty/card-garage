-- P0 guard: never let a catalog UNFREEZE masquerade as a price crash.
--
-- THE DEFECT. `tcgcsvGroupPricePlausibility()` refuses a whole group when most
-- of its prices would move materially, and the refusal `continue`s past BOTH the
-- pokemon_card_images upsert AND the tcgplayer_price_snapshots insert. So while
-- a group is refused it writes no history at all. `ME: 30th Celebration` was
-- refused every night from its 2026-09-16 release until 2026-09-22: 202 products
-- serving stale PRESALE prices (Mewtwo ex 157/128 stored at $829.99 against a
-- live tcgcsv market price of $80.60).
--
-- When the release-window fix in this same change lets that group through, ~232
-- cards correct in ONE run. `refresh_tcgplayer_price_deltas()` computes each
-- card's delta from its two most recent snapshots, so every one of those
-- corrections is published as a single overnight move — Mewtwo ex alone reads as
-- -$749. That would take most of dashboard_hot_movers (the home Top-24
-- carousel), enqueue those cards for sold comps at priority 99, and fire
-- `hot_mover_enter` alerts on a crash that never happened.
--
-- WHY NOT A GAP-AWARE RULE ("suppress when the delta spans a snapshot gap
-- > 48h"). It was the obvious candidate and it was MEASURED on prod
-- (2026-09-21) against the 24 cards actually in dashboard_hot_movers, matching
-- each card's stored max_abs delta back to the finish that produced it:
--
--     gap > 24h : 23 of 24      gap > 48h : 22 of 24      median gap : 577.5h
--
-- It has essentially no discriminating power. The cause is structural, not a
-- calibration problem: `insert_tcgplayer_snapshots_if_changed()` writes a
-- snapshot only when the price CHANGED, so the interval between a card's two
-- newest snapshots measures "how long this price sat still", and a big mover is
-- by construction a card that had been sitting still. A 48h rule would suppress
-- 92% of legitimate hot-mover entries. (Worth recording separately: this also
-- means the delta column has never been a 24-hour move, though the UI calls it
-- one. That is a pre-existing honesty bug, out of scope here.)
--
-- WHAT DOES DISCRIMINATE is the freeze itself, and the ONLY moment it is
-- knowable is inside the ingest run that recovers the group — the
-- tcgcsv_ingest_failed_groups row is deleted on success, and catalog-finalize
-- (which calls refresh_tcgplayer_price_deltas) runs afterwards. So
-- pokemon-card-images-ingest writes a marker row here at that instant, and the
-- delta refresh reads it.
--
-- THE PREDICATE IS SELF-LIMITING AND CARRIES NO TIME CONSTANT. A (card, finish)
-- delta is suppressed only while its OLD snapshot predates the recovery day and
-- its NEW one does not — i.e. exactly the one pair that straddles the freeze.
-- Once a genuinely post-recovery snapshot lands, the pair becomes
-- (new, recovery-day) and the delta computes normally on its own. Nothing has to
-- expire, and nothing needs un-suppressing by hand.
--
-- SUPPRESS MEANS NULL, NOT ZERO, AND ONLY THE DELTA. The corrected PRICE is
-- written and shown as normal — this only withholds the claim about how much it
-- moved overnight, which we genuinely do not know. Null (not 0) because
-- dashboard_hot_movers already filters `max_abs is not null`, and because the
-- app's standing convention is silence over an unverified number.

-- 1) Marker table -------------------------------------------------------------
create table if not exists public.catalog_group_freeze_recovery (
  group_id     integer primary key,
  card_set     text not null,
  frozen_since date not null,          -- last_success_date before the recovering run
  recovered_on date not null,          -- UTC ingest-run date of the recovery
  recovered_at timestamptz not null default now(),
  last_error   text
);

create index if not exists idx_catalog_group_freeze_recovery_card_set
  on public.catalog_group_freeze_recovery (card_set);

comment on table public.catalog_group_freeze_recovery is
  'One row per tcgcsv group that recovered from a PLAUSIBILITY refusal, written by pokemon-card-images-ingest at the instant it clears the tcgcsv_ingest_failed_groups row (the only moment the prior refusal is still knowable). Read by refresh_tcgplayer_price_deltas() to suppress the single freeze-spanning delta so an unfreeze cannot read as an overnight crash. Upserted on group_id, so it is bounded by the group count (~220) and needs no prune; pruning it would RESURRECT a suppressed delta on a card whose price never changed again. See 20261070000000.';

-- Operator-only surface (invariant #8). service_role bypasses RLS (the ingest
-- writes through it; refresh_tcgplayer_price_deltas is SECURITY DEFINER).
alter table public.catalog_group_freeze_recovery enable row level security;

drop policy if exists catalog_group_freeze_recovery_operator_read
  on public.catalog_group_freeze_recovery;
create policy catalog_group_freeze_recovery_operator_read
  on public.catalog_group_freeze_recovery
  for select
  to authenticated
  using ((select public.is_operator()));

grant select on public.catalog_group_freeze_recovery to authenticated;
grant all    on public.catalog_group_freeze_recovery to service_role;

-- 2) refresh_tcgplayer_price_deltas(): honour the marker ----------------------
-- Restated verbatim from 20260625020038_refresh_tcgplayer_price_deltas_single_scan.sql
-- (the current live definition) with three changes and NO others:
--   * `ranked` also carries ingested_at (it was already read, just not selected);
--   * new `frozen_cards` + `pairs` CTEs compute `spans_freeze` per (card, finish);
--   * the three per-finish CASE arms are gated on `not spans_freeze`.
-- The single-index-scan property that this function exists for is preserved:
-- `ranked` is unchanged and still MATERIALIZED, `frozen_cards` touches only the
-- cards of recovered sets (a few hundred rows), and the join onto `pairs` is by
-- pokemon_card_image_id.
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
        ) as spans_freeze
      from latest l
      join prev p on p.pokemon_card_image_id = l.pokemon_card_image_id
                 and p.sub_type_name = l.sub_type_name
      left join frozen_cards f on f.pokemon_card_image_id = l.pokemon_card_image_id
    ),
    -- Per-finish deltas. A freeze-spanning pair yields NULL rather than being
    -- filtered out: the row must survive so the UPDATE below CLEARS the stale
    -- pre-freeze delta instead of leaving it in place.
    finish_deltas as (
      select
        pokemon_card_image_id,
        case when not spans_freeze and sub_type_name in ('Normal', 'normal')
          then new_cents - old_cents end as d_normal,
        case when not spans_freeze and sub_type_name in ('Holofoil', 'Holo', 'holofoil')
          then new_cents - old_cents end as d_holo,
        case when not spans_freeze and sub_type_name in ('Reverse Holofoil', 'Reverse Holo', 'reverse holofoil')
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

-- 3) Seed the marker for the freeze that is live RIGHT NOW --------------------
-- The ingest can only mark a recovery it performs itself, and these three groups
-- are refused as of 2026-09-22 with a *_plausibility error and a last success of
-- 2026-09-16. Seeding them here means the guard is armed even if this migration
-- is applied in the same window as the Edge Function deploy, or if the first
-- unfrozen run happens before the deploy lands. `recovered_on = current_date`
-- because the recovery will happen on (or after) the day this is applied.
--
-- Harmless if the group is NOT in fact frozen: the predicate also requires the
-- card's OLD snapshot to predate recovered_on, which is false for any card being
-- updated normally.
insert into public.catalog_group_freeze_recovery
  (group_id, card_set, frozen_since, recovered_on, last_error)
select g.group_id, g.name, g.last_success_date, current_date,
       'seeded by 20261070000000 (live plausibility freeze)'
from (values
  (24722, 'ME: 30th Celebration',                    date '2026-09-16'),
  (24837, 'ME: 30th Celebration Classic Collection', date '2026-09-16'),
  (24461, 'MEE: Mega Evolution Energies',            date '2026-09-16')
) as g(group_id, name, last_success_date)
where exists (
  select 1 from public.tcgcsv_ingest_failed_groups f
  where f.group_id = g.group_id
    -- position(), not LIKE: '_' is a LIKE wildcard and would silently widen this.
    and position('_plausibility:' in coalesce(f.last_error, '')) > 0
)
on conflict (group_id) do nothing;
