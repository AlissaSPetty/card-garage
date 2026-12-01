-- ---------------------------------------------------------------------------
-- 20261084000000_retire_frozen_ppt_sold_comps.sql
--
-- One-off data correction (workstream ppt-graded-only, operator decisions
-- 2026-11-30): delete every CURRENT market_sold_comps row whose source is
-- 'pokemonpricetracker'. KEEP every market_sold_comp_snapshots row (PPT's
-- ~11.6k history rows included) — by explicit operator decision they stay as
-- history.
-- ---------------------------------------------------------------------------
--
-- WHY. PokemonPriceTracker removed raw/ungraded eBay sales from its API:
--   * its changelog (https://www.pokemonpricetracker.com/changelog.json) has
--     "Improved grading detection for eBay sales data" at 2026-10-14T17:05:49Z
--     — "Listings that don't clearly specify a grader and grade are no longer
--     included";
--   * its llms.txt says "Sales cover graded cards only — there are no
--     raw-card eBay sales … the former `ungraded` key (in soldListings,
--     salesByGrade and the type=ebay export) was removed in October 2026".
-- On prod the last source='pokemonpricetracker' snapshot is 2026-10-14
-- 17:01:10Z (the last [ppt_sold_fallback] log line 17:01:37Z), while graded
-- rows kept landing at the usual hourly rate. The paired Edge change in this
-- PR makes the PPT leg graded-only and removes the ungraded path, so PPT can
-- no longer write a comp at all: every source='pokemonpricetracker' row is
-- frozen by construction, which is why the selection below is simply the
-- source. They stay frozen today because the worker keeps last-known-good
-- whenever every live source returns empty — measured on prod 2026-11-30
-- (read-only), 54 of them were re-checked in the last 21 days and all kept
-- their old value.
--
-- MEASURED ON PROD, 2026-11-30 (read-only, before this migration):
--   * 91 rows / 91 cards, all with a value (none are sample_size=0
--     placeholders — an empty result writes source NULL, never this label).
--     Last valued: 5 in 2026-07, 9 in 2026-08, 11 in 2026-09, 66 in 2026-10
--     (newest 2026-10-14 12:10Z). So "frozen since the upstream change" is
--     true of 66; the other 25 were already stale PPT values on cards no
--     rotation was refreshing, and are just as unrefreshable now.
--   * 165 market_sold_comp_snapshots rows reference these 91 comps via
--     market_sold_comp_id (144 of them PPT-sourced); 11,637 snapshot rows have
--     source='pokemonpricetracker' in total. None of them is deleted.
--   * 7 rows back market_deal_finder (7 of 1,731 deal rows, 7 cards, TCG
--     $23.92–$194.51); re-measured 2026-12-01: 8 of 1,719 (8 cards, TCG
--     $19.99–$194.51) — the view moves with live listings. Those deals
--     disappear when this applies: each was priced against a PPT comp last
--     valued 2026-10-11..10-14, and each was re-checked verified-empty
--     2026-11-22..11-30 (no live source has a number for it). They are
--     re-enqueued below, so their next pass is minutes away; a deal returns
--     only if that pass produces a PriceCharting/Browse value.
--
-- FOREIGN KEYS (checked on prod 2026-11-30 via pg_constraint, and in the
-- migrations): exactly ONE constraint references market_sold_comps —
-- market_sold_comp_snapshots_market_sold_comp_id_fkey, ON DELETE SET NULL
-- (20260429120000). It is NOT cascade, so deleting a comp already leaves its
-- snapshots in place. This migration still nulls that column EXPLICITLY before
-- the delete and then asserts that every referencing snapshot and every PPT
-- snapshot survived, raising (and rolling back) otherwise — so the
-- "snapshots are kept" decision does not silently depend on the FK's delete
-- action staying SET NULL. The column is nullable and nothing reads it
-- (no view, function, Edge or frontend code joins on it). Other dependents are
-- keyed on (pokemon_card_image_id, card_type), not on the comp id, and need
-- nothing here: market_deal_finder and admin_sold_comp_outliers are views over
-- the live table; sold_comp_reviews' pinned verdicts simply stop matching;
-- sold_comp_source_blocks rows (20261082000000) are now inert and are left for
-- the operator. The one trigger, trg_market_sold_comps_last_comp_at,
-- recomputes pokemon_card_images.last_sold_comp_at from the card's remaining
-- comps on delete — the intended effect.
--
-- RE-ENQUEUE. Every deleted (card, finish) pair that is not low-value-excluded
-- gets one market_sold_enqueue_background(card, finish, 35) — priority 35, the
-- Part B band. "Low-value-excluded" is the predicate that function and every
-- automatic enqueuer use: pokemon_card_market_refresh.low_value_excluded_at IS
-- NOT NULL (the function re-checks it, and finish servability, itself). Why
-- every pair rather than only the unreachable ones: without it a deleted pair
-- shows no value until its normal path comes round — Part B when
-- next_sold_refresh_at comes due (weeks; ~1 year for a dormant card), the
-- sealed sweep for sealed, and NEVER for a numbered single with no TCG price
-- (Part B, Part C, the high-value backfill and the PriceCharting-mapped
-- enqueuer all require one). One prompt pass through observed -> PriceCharting
-- -> Browse replaces each frozen value with a current one or a verified-empty
-- placeholder. A pair priced under the low-value threshold but not yet
-- flagged is enqueued too; that pass sets the flag (one baseline fetch, by
-- policy). Measured on prod 2026-12-01 (read-only): 91 pairs, 5 of them
-- low-value-excluded, so this enqueues 86 — all 86 servable, none already
-- queued. 23 of the 86 are the no-TCG-price singles, which are back to "no
-- rotation reaches them" after this pass: a pre-existing gap, a follow-up.
--
-- CONCURRENCY. The target rows are locked FOR UPDATE by the same statement
-- that captures their ids, and stay locked to commit. While locked, no worker
-- upsert can change their source or value (it waits, then finds the row gone
-- and inserts a fresh comp), and no snapshot can be inserted against them (its
-- FK check needs a KEY SHARE lock, which conflicts). So the locked set is
-- exactly the set deleted; the delete still re-checks source =
-- 'pokemonpricetracker' as belt-and-braces, and the migration raises (rolling
-- back the snapshot detach too) unless it deleted every locked row. That is
-- what guarantees the FK-nulling touched only snapshots of comps that were
-- actually deleted. Lock scope: the ~91 target rows only, held for the length
-- of one small transaction.
--
-- market_sold_comps is single-writer (queue worker, invariant #1); this is the
-- sanctioned migration-borne one-off correction (precedents 20260702150000,
-- 20260720000000, 20261017000000, 20261019000000, 20261025000000,
-- 20261075000000, 20261079000000). Unlike 20261075000000 / 20261079000000 it
-- deletes NO snapshots. It writes no value — it only removes values and
-- enqueues work for the worker, which stays the only comp writer.
--
-- COLUMN COMMENTS. ppt_lookup_misses.last_empty_at / empties are re-described
-- for the graded-only meaning of "empty" (20261077000000's comments still say
-- "no ungraded AND no graded sold data"). Metadata only; the TTL logic lives in
-- pptLookupCacheFresh() and is unchanged.
--
-- Properties: self-selecting (no hardcoded ids — the counts above are the
-- authoring-time snapshot of the same selection), data-only apart from the two
-- column comments (no table / function / cron change), no-op-safe (re-running
-- finds nothing to delete and rewrites the same comments). Deploy order
-- does not matter: the pre-change worker cannot write a PPT comp either, since
-- PPT returns no ungraded data.
-- ---------------------------------------------------------------------------

do $$
declare
  v_comp_ids    uuid[];
  v_deleted_ids uuid[];
  v_snap_ids    uuid[];
  v_re_cards    uuid[];
  v_re_types    public.market_rss_card_type[];
  v_ppt_snaps_before bigint;
  v_ppt_snaps_after  bigint;
  v_kept        int;
  v_nulled      int;
  v_comps       int;
  v_enqueued    int := 0;
begin
  -- 0. Lock the targets and capture their ids in one statement (see
  --    CONCURRENCY in the header). Held until commit.
  select coalesce(array_agg(t.id), '{}')
    into v_comp_ids
    from (
      select c.id
        from public.market_sold_comps c
       where c.source = 'pokemonpricetracker'
         for update
    ) t;

  select coalesce(array_agg(s.id), '{}')
    into v_snap_ids
    from public.market_sold_comp_snapshots s
   where s.market_sold_comp_id = any (v_comp_ids);

  select count(*) into v_ppt_snaps_before
    from public.market_sold_comp_snapshots
   where source = 'pokemonpricetracker';

  -- Every target pair that is not low-value-excluded (see header) — the same
  -- predicate market_sold_enqueue_background() applies. Collected BEFORE the
  -- delete; enqueued AFTER it.
  select coalesce(array_agg(c.pokemon_card_image_id order by c.id), '{}'),
         coalesce(array_agg(c.card_type order by c.id), '{}')
    into v_re_cards, v_re_types
    from public.market_sold_comps c
   where c.id = any (v_comp_ids)
     and not exists (
           select 1
             from public.pokemon_card_market_refresh r
            where r.pokemon_card_image_id = c.pokemon_card_image_id
              and r.low_value_excluded_at is not null
         );

  -- 1. Detach the history explicitly (what ON DELETE SET NULL would do), so
  --    the snapshots survive whatever the FK's delete action is.
  update public.market_sold_comp_snapshots s
     set market_sold_comp_id = null
   where s.id = any (v_snap_ids);
  get diagnostics v_nulled = row_count;

  -- 2. The frozen comps themselves. The source re-check is belt-and-braces:
  --    the rows are locked, so it cannot exclude any of them.
  with d as (
    delete from public.market_sold_comps c
     where c.id = any (v_comp_ids)
       and c.source = 'pokemonpricetracker'
    returning c.id
  )
  select coalesce(array_agg(d.id), '{}') into v_deleted_ids from d;
  v_comps := coalesce(array_length(v_deleted_ids, 1), 0);
  if v_comps <> coalesce(array_length(v_comp_ids, 1), 0) then
    -- Step 1 detached snapshots of every locked comp; if any of them survived
    -- the delete, that detach was wrong for it. Roll the whole thing back.
    raise exception 'retire_frozen_ppt_sold_comps: locked % comps but deleted % — aborting',
      coalesce(array_length(v_comp_ids, 1), 0), v_comps;
  end if;

  -- 3. Assert nothing was lost from the history we are keeping.
  select count(*) into v_kept
    from public.market_sold_comp_snapshots
   where id = any (v_snap_ids);
  select count(*) into v_ppt_snaps_after
    from public.market_sold_comp_snapshots
   where source = 'pokemonpricetracker';
  if v_kept <> coalesce(array_length(v_snap_ids, 1), 0)
     or v_ppt_snaps_after < v_ppt_snaps_before then
    raise exception 'retire_frozen_ppt_sold_comps: snapshot history lost (referencing kept % of %, ppt snapshots % -> %) — aborting',
      v_kept, coalesce(array_length(v_snap_ids, 1), 0),
      v_ppt_snaps_before, v_ppt_snaps_after;
  end if;

  -- 4. One prompt pass for every pair that is not low-value-excluded.
  for i in 1 .. coalesce(array_length(v_re_cards, 1), 0) loop
    perform public.market_sold_enqueue_background(v_re_cards[i], v_re_types[i], 35);
    v_enqueued := v_enqueued + 1;
  end loop;

  raise notice 'retire_frozen_ppt_sold_comps: deleted % comps; detached % snapshots (all kept); % pokemonpricetracker snapshots kept; re-enqueued % non-low-value pairs',
    v_comps, v_nulled, v_ppt_snaps_after, v_enqueued;
end $$;

-- ---------------------------------------------------------------------------
-- ppt_lookup_misses: "empty" is graded-only now (see COLUMN COMMENTS above).
-- ---------------------------------------------------------------------------
comment on column public.ppt_lookup_misses.last_empty_at is
  'Last time PPT knew the card and its grade host (ebay.salesByGrade, else prices/grades) held no grade keys — no graded sales. Set by the graded-only refresh (refreshPptGradedData) since 2026-11-30; 20261077000000-era rows meant "no ungraded AND no graded data". Never set for a card with graded data (its lookup is the refresh), nor for a missing ebay section / grade host or unparseable grade keys (logged, retried). Same TTL as last_miss_at: 7 d, 2 d newest-release sets.';
comment on column public.ppt_lookup_misses.empties is
  'Count of cached PPT empties (last_empty_at: card known, no graded sales). Kept apart from misses so "not in PPT" and "no graded sales in PPT" stay distinguishable.';
