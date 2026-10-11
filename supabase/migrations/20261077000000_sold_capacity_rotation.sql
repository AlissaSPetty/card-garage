-- 20261077000000_sold_capacity_rotation.sql
--
-- Data-audit PR 6 — sold-comp refresh capacity and freshness
-- (docs/DATA_AUDIT_FIX_PLAN.md PR 6; operator gates answered 2026-10-08).
--
-- DIAGNOSIS (prod, 2026-10-08)
-- ----------------------------
-- * market_sold_fetch_health.time_budget_hits 7-11 / 24 h at batch 22. The
--   over-budget runs are the :50 worker slot: the hourly :45 PPT tranche
--   (market_sold_sweep_background(0, 100), priority 35) enqueues its whole
--   hourly due-set at once, and most of it is cards PPT cannot answer and that
--   have never been searched on PriceCharting, so each one does a first-pass
--   /api/products search (~3.8 s vs ~2.0 s cached). 10-18 of those land in the
--   one :50 run. (Measured: the tranche's due-set is small — 20 rows at
--   measurement, 19 of them never PC-searched — so the tranche is NOT
--   saturated; it enqueues whatever came due in the hour, in one lump.)
-- * Priority 30 (the PriceCharting enqueuer) held 3,783 ready rows, oldest
--   37 h: the daily "enqueue every mapped card" (5,739 eligible, 5,000 cap)
--   outruns what the bottom band gets. 3,666 of the queued rows' target comps
--   were already < 3 days old. In the last 24 h 2,586 of the 2,946 comps the
--   worker touched were PriceCharting refreshes.
-- * stale_ratio_pct 20.5 -> 27.9 (10-02 -> 10-08). Two structural causes: the
--   cold sold tier (30 d) is longer than the 21-day staleness threshold, and
--   the tranche refreshes the PRIMARY finish only, so a priced comp on any
--   other finish never refreshes through it.
--
-- WHAT THIS MIGRATION DOES (one item per operator decision)
-- ---------------------------------------------------------
--  1. PPT tranche split: the hourly 100-card job becomes 4 jobs x 25 cards at
--     :05/:20/:35/:50 — same priority (35), same 100/hr ceiling. Spreads the
--     first-pass PriceCharting searches ~4x thinner per worker run.
--  2. market_sold_enqueue_pricecharting_mapped() becomes a 3-day ROTATION:
--     only mapped cards whose target-finish comp is missing or >= 2.5 days old
--     (see the function header for why 2.5, not 3), stalest first, cap 15,000.
--     Sealed now targets the Normal finish (see header — the old SQL picked
--     Holo for a sealed product with no TCG price JSON, a guaranteed no-op job).
--     One-off: drops the unleased priority-30 queue rows the new rule would not
--     have enqueued (target comp already fresh, or a sealed non-Normal finish).
--  3. Cold tier vs staleness (fix B): the 30 -> 21 d change for PRICED cards
--     lives in Edge code (_shared/listing/market_refresh.ts
--     PRICED_COLD_SOLD_REFRESH_DAYS, applied in processSoldFinish). This
--     migration only does the bounded one-off pull-in of rows already
--     scheduled 30 d out (section 4).
--  4. Non-primary finishes (fix C): market_sold_sweep_background gains Part C
--     (third arg p_nonprimary_batch, default 0 so existing callers are
--     unchanged): non-primary finishes that already carry a priced comp, not
--     checked in 21 d, stalest first, priority 35.
--  5. PPT "empty" cache: ppt_lookup_misses gains last_empty_at + empties; the
--     Edge PPT leg records an empty there (only when graded is not data) and
--     skips PPT within the same TTL as a miss. last_miss_at becomes nullable
--     (an empty-only row must not fabricate a miss) and misses defaults to 0.
--
-- Untouched: the worker (batch secret stays 22, time budget 100 s, */10
-- cadence), the 21-day staleness threshold, dormancy and its >= $50 exemption,
-- every other enqueuer and every priority band.
--
-- DEPLOY ORDER: apply this migration BEFORE deploying the Edge change. Old
-- Edge code is fine on the new table (it always writes last_miss_at + misses
-- explicitly). New Edge code on the OLD table fails open but costs credits:
-- its select of last_empty_at errors, so the whole PPT negative cache —
-- misses included — reads as cold until the migration lands (bounded by
-- consume_ppt_call's daily cap), and the empty write is logged and dropped.

-- ===========================================================================
-- 5. ppt_lookup_misses: the PPT "empty" cache
-- ===========================================================================
-- A separate column, not a separate table: one row read per lookup covers both
-- negative outcomes, and pptLookupCacheFresh() checks both. `misses` keeps
-- meaning "PPT has no such card"; `empties` counts "PPT knows the card but has
-- no ungraded and no graded sales". The only other reader,
-- market_sold_requeue_dead_letters(), tests `last_miss_at > now() - 7 days`,
-- which a NULL fails — so an empty-only row is (correctly) not treated as
-- "PPT can't serve this card" there.
alter table public.ppt_lookup_misses
  add column if not exists last_empty_at timestamptz,
  add column if not exists empties       int not null default 0;

alter table public.ppt_lookup_misses
  alter column last_miss_at drop not null,
  alter column last_miss_at drop default,
  alter column misses       set default 0;

alter table public.ppt_lookup_misses
  drop constraint if exists ppt_lookup_misses_has_outcome;
alter table public.ppt_lookup_misses
  add constraint ppt_lookup_misses_has_outcome
  check (last_miss_at is not null or last_empty_at is not null);

comment on column public.ppt_lookup_misses.last_miss_at is
  'Last time PPT had no record of the card (ppt_no_card_in_response). NULL = never missed (row exists only for an empty). Skips PPT for 7 d (2 d newest-release sets).';
comment on column public.ppt_lookup_misses.last_empty_at is
  'Last time PPT knew the card but returned no ungraded AND no graded sold data (20261077000000). Same TTL as last_miss_at. Never set for a graded-only card — its lookup refreshes graded prices.';
comment on column public.ppt_lookup_misses.empties is
  'Count of cached PPT empties (kept apart from misses so "not in PPT" and "no sales in PPT" stay distinguishable).';

-- ===========================================================================
-- 4. market_sold_sweep_background(): add Part C (non-primary finishes)
-- ===========================================================================
-- Parts A and B are reproduced verbatim from prod's pg_get_functiondef
-- (2026-10-08, last restated by 20260930000000's threshold-helper change).
-- The signature grows a third arg, so the 2-arg version is dropped first —
-- leaving both would make every existing 2-arg call ambiguous.
--
-- PART C. Part B refreshes the PRIMARY finish only, because that is the only
-- finish PPT may write (tryPptSoldFallback returns null before any DB read or
-- credit spend when cardType != the primary finish). A priced comp on any
-- other finish therefore never refreshed — measured 2026-10-08: 231 priced
-- non-primary comps on cards not low-value-excluded, 191 of them > 21 d stale
-- (186 servable). Part C enqueues them on their OWN clock — the comp row's
-- coalesce(last_checked_at, updated_at) (the CLAUDE.md freshness convention),
-- not the card-level next_sold_refresh_at, which whichever finish ran last
-- overwrites. Window = 21 d, matching the priced-cold cadence of fix B.
-- Same band as Part B (35). A non-primary job spends NO PPT credits (primary
-- gate above); it may spend one PriceCharting call when the finish happens to
-- be the PC target (Holo on a card whose primary is Normal), and otherwise
-- ends at one Browse call.
drop function if exists public.market_sold_sweep_background(int, int);

create or replace function public.market_sold_sweep_background(
  p_observed_batch    int default 10,
  p_ppt_batch         int default 1,
  p_nonprimary_batch  int default 0
)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_card    record;
  v_finish  public.market_rss_card_type;
  v_count   int := 0;
begin
  -- Part A: cards with usable observed-sales summaries (servable for free).
  -- Excludes sub-$1 cards (structurally unservable bulk-listing band) and
  -- any card+finish with a dead-letter row, active or permanently retired.
  for v_card in
    select s.pokemon_card_image_id
    from public.market_observed_sold_summary s
    join public.pokemon_card_images pci
      on pci.id = s.pokemon_card_image_id
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = s.pokemon_card_image_id
    where s.sample_size >= 3
      and s.most_recent_observed_at > now() - interval '30 days'
      and pci.tcgplayer_price_cents >= 100
      and public.market_sold_finish_servable(s.pokemon_card_image_id, s.card_type)
      and s.pokemon_card_image_id not in
        (select pokemon_card_image_id from public.dashboard_hot_movers)
      and not exists (
        select 1 from public.market_sold_finish_dead_letter dl
        where dl.pokemon_card_image_id = s.pokemon_card_image_id
          and dl.card_type = s.card_type
      )
    group by s.pokemon_card_image_id
    having (min(pmr.next_sold_refresh_at) is null or min(pmr.next_sold_refresh_at) < now())
    order by min(pmr.next_sold_refresh_at) asc nulls first
    limit p_observed_batch
  loop
    for v_finish in
      select s2.card_type
      from public.market_observed_sold_summary s2
      join public.pokemon_card_images pci2
        on pci2.id = s2.pokemon_card_image_id
      where s2.pokemon_card_image_id = v_card.pokemon_card_image_id
        and s2.sample_size >= 3
        and s2.most_recent_observed_at > now() - interval '30 days'
        and pci2.tcgplayer_price_cents >= 100
        and public.market_sold_finish_servable(s2.pokemon_card_image_id, s2.card_type)
        and not exists (
          select 1 from public.market_sold_finish_dead_letter dl
          where dl.pokemon_card_image_id = s2.pokemon_card_image_id
            and dl.card_type = s2.card_type
        )
    loop
      perform public.market_sold_enqueue_background(
        v_card.pokemon_card_image_id, v_finish, 50
      );
    end loop;
    v_count := v_count + 1;
  end loop;

  -- Part B: priced cards for the PPT tranche — primary finish only. Sealed
  -- products (card_number null/blank) are excluded: PPT is a singles-only
  -- database and can never serve them, so selecting them here is guaranteed
  -- wasted work that only shows up later as no_sold_data_source_available.
  -- Price floor lowered $3.00 -> $0.99 (20260907000000) to match the
  -- low-value exclusion floor — see migration header for the data behind it.
  for v_card in
    select
      pci.id,
      pci.card_number,
      (select f from public.tcgplayer_active_finishes(pci.id) as f limit 1) as primary_finish
    from public.pokemon_card_images pci
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = pci.id
    where pci.tcgplayer_product_id is not null
      and pci.tcgplayer_price_cents >= public.low_value_price_threshold_cents()
      and pci.card_number is not null
      and trim(pci.card_number) <> ''
      and pci.id not in
        (select pokemon_card_image_id from public.dashboard_hot_movers)
      and not exists (
        select 1 from public.market_observed_sold_summary s
        where s.pokemon_card_image_id = pci.id
          and s.sample_size >= 3
          and s.most_recent_observed_at > now() - interval '30 days'
      )
      and not exists (
        select 1 from public.market_sold_finish_dead_letter dl
        where dl.pokemon_card_image_id = pci.id
      )
      and (pmr.next_sold_refresh_at is null or pmr.next_sold_refresh_at < now())
    order by pmr.next_sold_refresh_at asc nulls first, pci.tcgplayer_price_cents desc
    limit p_ppt_batch
  loop
    v_finish := coalesce(v_card.primary_finish, 'Normal'::public.market_rss_card_type);
    perform public.market_sold_enqueue_background(v_card.id, v_finish, 35);
    v_count := v_count + 1;
  end loop;

  -- Part C (20261077000000): non-primary finishes that already carry a priced
  -- comp, not checked in 21 days, stalest first. Same singles/price/hot-mover/
  -- dead-letter/low-value filters as Part B; market_sold_enqueue_background()
  -- re-checks servability and low-value exclusion. Like Part B it does not skip
  -- rows already queued — an unprocessed row is re-selected (a no-op upsert),
  -- which throttles the part to what the worker actually drains.
  if p_nonprimary_batch > 0 then
    for v_card in
      select s.pokemon_card_image_id as id, s.card_type
      from public.market_sold_comps s
      join public.pokemon_card_images pci
        on pci.id = s.pokemon_card_image_id
      left join public.pokemon_card_market_refresh pmr
        on pmr.pokemon_card_image_id = s.pokemon_card_image_id
      where s.average_price_cents is not null
        and coalesce(s.last_checked_at, s.updated_at) < now() - interval '21 days'
        and pci.tcgplayer_price_cents >= public.low_value_price_threshold_cents()
        and pci.card_number is not null
        and trim(pci.card_number) <> ''
        and pmr.low_value_excluded_at is null
        and s.card_type is distinct from
          (select f from public.tcgplayer_active_finishes(pci.id) as f limit 1)
        and pci.id not in
          (select pokemon_card_image_id from public.dashboard_hot_movers)
        and not exists (
          select 1 from public.market_sold_finish_dead_letter dl
          where dl.pokemon_card_image_id = s.pokemon_card_image_id
            and dl.card_type = s.card_type
        )
      order by coalesce(s.last_checked_at, s.updated_at) asc
      limit p_nonprimary_batch
    loop
      perform public.market_sold_enqueue_background(v_card.id, v_card.card_type, 35);
      v_count := v_count + 1;
    end loop;
  end if;

  return v_count;
end;
$function$;

-- Invariant #9: internal definer function, not a client surface.
revoke execute on function public.market_sold_sweep_background(int, int, int)
  from public, anon, authenticated;
grant execute on function public.market_sold_sweep_background(int, int, int)
  to service_role;

-- ===========================================================================
-- 1. PPT tranche: 1 x 100/hr at :45  ->  4 x 25 at :05/:20/:35/:50
-- ===========================================================================
-- Same priority (35, hard-coded in Part B) and the same 100 cards/hour
-- ceiling. Each tick also carries Part C at 2 rows (8/hr, 192/day ceiling —
-- the 186-row backlog clears in about a day, then steady state is ~11/day).
-- Neighbouring sold enqueuers on these minutes: :35 shares its minute with
-- sold-comps-enqueue-sealed (500/tick, priority 40 — it dequeues ahead of
-- this band either way); :50 coincides with a sold-comps-queue-worker tick
-- (*/10). Nothing else sold-side fires at :05/:20 (enqueue-due, newest-sets
-- and the observed sweep run at :00/:30; high-value backfill at :00 every 6 h;
-- the PriceCharting enqueuer at 05:00; dead-letter requeue at 04:40).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'sold-comps-ppt-tranche') then
    perform cron.unschedule('sold-comps-ppt-tranche');
  end if;
end $$;

select cron.schedule(
  'sold-comps-ppt-tranche-05',
  '5 * * * *',
  $$ select public.market_sold_sweep_background(0, 25, 2) $$
);
select cron.schedule(
  'sold-comps-ppt-tranche-20',
  '20 * * * *',
  $$ select public.market_sold_sweep_background(0, 25, 2) $$
);
select cron.schedule(
  'sold-comps-ppt-tranche-35',
  '35 * * * *',
  $$ select public.market_sold_sweep_background(0, 25, 2) $$
);
select cron.schedule(
  'sold-comps-ppt-tranche-50',
  '50 * * * *',
  $$ select public.market_sold_sweep_background(0, 25, 2) $$
);

-- ===========================================================================
-- 2. market_sold_enqueue_pricecharting_mapped(): 3-day rotation
-- ===========================================================================
-- Reproduced from prod's pg_get_functiondef (2026-10-08, = 20261054000000)
-- with four changes:
--
--  (a) FRESHNESS GATE. A card is enqueued only when the comp row on its target
--      finish is missing or was last checked p_refresh_days ago, measured with
--      coalesce(last_checked_at, updated_at) — the CLAUDE.md freshness
--      convention (a verified-empty recheck bumps only last_checked_at). ANY
--      source counts: if PPT or the observed leg refreshed the finish, a PC
--      call would be wasted anyway (PC sits after them in the chain).
--      The cut is p_refresh_days minus 12 h because the job runs ONCE a day:
--      a card checked at 06:00 is 2 d 23 h old at the 05:00 run three days
--      later and would otherwise slip to a 4-day cycle. "Older than 2.5 d at a
--      daily sample" is exactly "due on the 3rd daily run".
--  (b) NO SILENT CAP. p_limit 5,000 -> 15,000. Measured eligible: 5,739, of
--      which ~1,900/day come due at a 3-day rotation; the old 5,000 cap was
--      below the eligible set and silently dropped the cheapest cards every
--      day. 15,000 = the PriceCharting daily call cap
--      (consume_pricecharting_call, 20261052000000): an enqueued card costs at
--      most one PC call, so the enqueuer can never queue more than a day of PC
--      budget could serve. It is a safety bound, not a working limit.
--  (c) STALEST FIRST, AT DEQUEUE TOO. Selection is ordered missing-first then
--      oldest check, and new rows get enqueued_at offsets of 1 microsecond in
--      that order (all <= now()), because market_sold_dequeue orders by
--      priority, enqueued_at, id — with one shared now() the band would drain
--      in uuid order. Rows already queued keep their (older) enqueued_at via
--      the unchanged on-conflict, so they stay ahead: FIFO within the band.
--  (d) SEALED TARGETS NORMAL. The worker writes sealed only to Normal
--      (processSoldFinish returns before any fetch for a sealed non-Normal
--      finish) and priceChartingTargetFinish() resolves a sealed product with
--      no TCG price JSON to Normal — but the SQL took Holo from
--      tcgplayer_active_finishes()'s all-three fallback, so ~514 sealed
--      products/day got a no-op Holo job and their Normal comp was never
--      PC-refreshed through this path (measured 2026-10-08: 548 mapped cards
--      with no comp on the SQL target finish, 514 of them with a comp on
--      another finish).
--
-- NEW MAPPINGS need no trigger: a mapping row is only ever created by a worker
-- pass that searched PriceCharting, and that same pass writes the comp from
-- the search response's loose-price — so a new mapping is born fresh. A mapped
-- card with NO target-finish comp is "missing" and is enqueued (first) at the
-- next daily run.
drop function if exists public.market_sold_enqueue_pricecharting_mapped(int, int, int);

create or replace function public.market_sold_enqueue_pricecharting_mapped(
  p_min_tcg_cents_singles int default 500,
  p_priority              int default 30,
  p_limit                 int default 15000,
  p_refresh_days          int default 3
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  with mapped_cards as (
    select p.id,
           p.tcgplayer_price_cents,
           coalesce(btrim(p.card_number), '') = '' as sealed
      from public.pokemon_card_images p
      join public.pokemon_card_pricecharting_id m
        on m.pokemon_card_image_id = p.id
      left join public.pokemon_card_market_refresh r
        on r.pokemon_card_image_id = p.id
      where m.pricecharting_id is not null         -- exclude negative-cache rows
        and r.low_value_excluded_at is null         -- skip excluded products
        and (
          -- sealed (blank card_number): all confirmed-mapped products
          coalesce(btrim(p.card_number), '') = ''
          -- singles: require minimum TCG price
          or p.tcgplayer_price_cents >= p_min_tcg_cents_singles
        )
  ),
  targets as (
    -- Exactly ONE finish per card, matching priceChartingTargetFinish():
    -- sealed -> Normal; singles -> Holo > Normal > first active. Singles with
    -- no active finish produce no row (CROSS JOIN collapses) and are skipped —
    -- safe because tcgplayer_active_finishes() returns a full fallback set
    -- when pricing data is absent.
    select c.id as pokemon_card_image_id,
           'Normal'::public.market_rss_card_type as card_type,
           c.tcgplayer_price_cents
      from mapped_cards c
      where c.sealed
    union all
    (select distinct on (c.id)
            c.id, t.f, c.tcgplayer_price_cents
       from mapped_cards c
       cross join lateral public.tcgplayer_active_finishes(c.id) as t(f)
       where not c.sealed
       order by c.id,
         case t.f
           when 'Holo'   then 1
           when 'Normal' then 2
           else               3
         end)
  ),
  due as (
    select t.pokemon_card_image_id,
           t.card_type,
           row_number() over w as rn,
           count(*)     over () as n
      from targets t
      left join public.market_sold_comps s
        on s.pokemon_card_image_id = t.pokemon_card_image_id
       and s.card_type             = t.card_type
      where s.id is null
         or coalesce(s.last_checked_at, s.updated_at)
              < now() - make_interval(days => p_refresh_days) + interval '12 hours'
      window w as (
        order by coalesce(s.last_checked_at, s.updated_at) asc nulls first,
                 t.tcgplayer_price_cents desc nulls last,
                 t.pokemon_card_image_id
      )
      order by coalesce(s.last_checked_at, s.updated_at) asc nulls first,
               t.tcgplayer_price_cents desc nulls last,
               t.pokemon_card_image_id
      limit greatest(1, p_limit)
  ),
  bump_leased as (
    -- Cards already leased to a worker: raise their priority so a mid-flight
    -- card isn't left below the PC enqueuer's band.
    update public.market_sold_finish_queue q
       set priority = greatest(q.priority, p_priority)
      from due d
      where q.pokemon_card_image_id = d.pokemon_card_image_id
        and q.card_type             = d.card_type
        and q.lease_until is not null
        and q.lease_until >= now()
      returning q.pokemon_card_image_id
  )
  insert into public.market_sold_finish_queue (
    pokemon_card_image_id, card_type, priority, enqueued_at
  )
  select d.pokemon_card_image_id,
         d.card_type,
         p_priority,
         -- stalest first at dequeue: 1 us apart, all <= now()
         now() - (d.n - d.rn) * interval '1 microsecond'
    from due d
  on conflict (pokemon_card_image_id, card_type) do update
    set priority = greatest(
          public.market_sold_finish_queue.priority,
          excluded.priority
        )
    where public.market_sold_finish_queue.lease_until is null
       or public.market_sold_finish_queue.lease_until < now();
end;
$function$;

-- Invariant #9: internal definer function, not a client surface.
revoke execute on function public.market_sold_enqueue_pricecharting_mapped(int, int, int, int)
  from public, anon, authenticated;
grant execute on function public.market_sold_enqueue_pricecharting_mapped(int, int, int, int)
  to service_role;

-- The cron job calls the function with no args, so its command is unchanged;
-- re-asserted so the schedule lives next to the definition it drives.
select cron.schedule(
  'sold-comps-enqueue-pricecharting-mapped',
  '0 5 * * *',
  $$ select public.market_sold_enqueue_pricecharting_mapped() $$
);

-- One-off: drop the unleased priority-30 rows the new rule would not have
-- enqueued, so the bottom band stops spending capacity on comps refreshed in
-- the last 2.5 days (measured: 3,666 of 3,783 queued rows) and on the sealed
-- no-op finishes (d). Priority 30 is used by this enqueuer alone. Leased rows
-- are left to finish. Deleting a queue row loses nothing: anything still due
-- is re-enqueued by the next daily run.
delete from public.market_sold_finish_queue q
 using public.pokemon_card_images p
 where p.id = q.pokemon_card_image_id
   and q.priority = 30
   and (q.lease_until is null or q.lease_until < now())
   and (
     (coalesce(btrim(p.card_number), '') = '' and q.card_type <> 'Normal')
     or exists (
       select 1 from public.market_sold_comps s
        where s.pokemon_card_image_id = q.pokemon_card_image_id
          and s.card_type             = q.card_type
          and coalesce(s.last_checked_at, s.updated_at)
                >= now() - interval '3 days' + interval '12 hours'
     )
   );

-- ===========================================================================
-- 3. Fix B one-off: pull in priced rows already scheduled 30 d out
-- ===========================================================================
-- The 21-day priced-cold cadence (Edge) only applies from a card's NEXT pass;
-- rows written before the deploy still sit ~30 d out and would stay stale for
-- up to 9 more days each. Measured 2026-10-08: 16,036 rows scheduled at
-- exactly 30 d, 15,259 of them on a card with a priced comp, 3,782 of those
-- already past 21 days since their last pass.
--
-- Selection: next - last_sold_ingest_at is 30 d (+/- 12 h) — the cold tier is
-- the only 30-day sold interval, so this is "written by a cold pass" — and the
-- card carries a priced comp. Dormant (365 d) and the 1/3/7-day tiers are
-- untouched. New value: last pass + 21 d, never later than the current value.
-- Rows already past 21 d would all come due at once, so they are SPREAD over
-- the next 3 days by a stable hash of the card id: the tranche is capped at
-- 100/hr anyway, and the spread keeps the first-pass PriceCharting searches in
-- that backlog (~584 of the 3,782 measured: PPT-unanswerable and never
-- PC-searched) at about the steady proportion per tick instead of front-loading
-- them. Cost: ~3,800 extra priority-35 jobs over 3 days (~1,260/day), then the
-- steady +~220/day of a 21-d instead of 30-d cycle on the priced cold set.
update public.pokemon_card_market_refresh r
   set next_sold_refresh_at = least(
         r.next_sold_refresh_at,
         case
           when r.last_sold_ingest_at + interval '21 days' > now()
             then r.last_sold_ingest_at + interval '21 days'
           else now()
             + (mod(abs(hashtext(r.pokemon_card_image_id::text)::bigint), 4320))
               * interval '1 minute'
         end
       )
 where r.last_sold_ingest_at is not null
   and r.next_sold_refresh_at > now()
   and r.next_sold_refresh_at - r.last_sold_ingest_at
         between interval '29 days 12 hours' and interval '30 days 12 hours'
   and exists (
     select 1 from public.market_sold_comps s
      where s.pokemon_card_image_id = r.pokemon_card_image_id
        and s.average_price_cents is not null
   );
