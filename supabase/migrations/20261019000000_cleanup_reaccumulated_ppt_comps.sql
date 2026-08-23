-- ---------------------------------------------------------------------------
-- One-off data correction (round 2): delete the PPT sold comps that
-- re-accumulated because the 2026-08-21 write-guard hardening never deployed.
-- ---------------------------------------------------------------------------
-- Identical defect + selection to 20261017000000 — see that migration's header
-- for the full name-collision / no-overwrite / finish-drift rationale. This is
-- a follow-on cleanup, not a new class.
--
-- Why a second cleanup was needed: the hardened guard (ppt_sold_guard.ts,
-- committed 4e6728e on 2026-08-21) sat undeployed for two days because CI's
-- deploy-functions job was silently SKIPPING (a wall-clock time-bomb test in
-- collectionMetrics.test.ts flipped red once real time drifted >21d past its
-- fixture, and deploy-functions `needs: [root, listing-admin]` so a red test
-- job skips the deploy rather than failing it — the exact invisible-skip class
-- that job exists to prevent). The old guard stayed live and wrote 3 fresh
-- gross self-consistent >8x name-collision comps on 2026-08-21 before the fix
-- (commit 47df125) unblocked CI and the worker redeployed 2026-08-23:
--     Unown (W)  W/28    Holo    $695.00  vs $42.00 market  (16.5x, n=1)
--     Unown (U)  U/28    Holo    $475.00  vs $38.50 market  (12.3x, n=1)
--     Lickitung  090/147 Normal  $218.50  vs $26.61 market  ( 8.2x, n=1)
-- No-overwrite semantics preserve these (the now-live guard blocks only NEW
-- writes), so they need a migration-borne delete exactly like 20261017000000.
--
-- Selection is byte-for-byte the same as 20261017000000: PPT/observed source,
-- per-finish TCG baseline with card-level fallback, SELF-CONSISTENT baselines
-- only (market inside its own low..high — a self-contradictory baseline is the
-- suspect number and is kept for the outliers panel), ratio > 8x (well above
-- the guard's 4x write band; DELETE is irreversible so this targets only gross
-- contamination). The matched PPT/observed snapshot rows go too so
-- card_price_history stops forward-filling the junk. market_observed_sales is
-- permanent by policy and untouched.
--
-- market_sold_comps is single-writer (queue worker, invariant #1); this is the
-- sanctioned migration-borne one-off correction (precedents 20260702150000,
-- 20260720000000, 20261017000000). Data-only; re-running is a no-op once the
-- rows are gone.
-- ---------------------------------------------------------------------------

do $$
declare
  v_pair record;
  v_comps int := 0;
  v_snaps int := 0;
  n int;
begin
  for v_pair in
    with cand as (
      select msc.pokemon_card_image_id as card_id,
             msc.card_type,
             msc.average_price_cents   as avg_cents,
             case msc.card_type::text
               when 'Holo'         then 'Holofoil'
               when 'Reverse Holo' then 'Reverse Holofoil'
               else msc.card_type::text            -- 'Normal' -> 'Normal'
             end as finish_key,
             pci.tcgplayer_prices_by_finish as bf,
             pci.tcgplayer_price_cents      as card_cents
        from public.market_sold_comps   msc
        join public.pokemon_card_images pci on pci.id = msc.pokemon_card_image_id
       where msc.source in ('pokemonpricetracker', 'observed')
         and msc.sample_size > 0
         and msc.average_price_cents is not null
    ),
    resolved as (
      select c.card_id, c.card_type, c.avg_cents,
             coalesce(
               (c.bf -> c.finish_key ->> 'market_cents')::numeric,
               c.card_cents::numeric
             ) as market,
             case when (c.bf -> c.finish_key ->> 'market_cents') is not null
                  then (c.bf -> c.finish_key ->> 'low_cents')::numeric end as low,
             case when (c.bf -> c.finish_key ->> 'market_cents') is not null
                  then (c.bf -> c.finish_key ->> 'high_cents')::numeric end as high
        from cand c
    )
    select card_id, card_type
      from resolved
     where market is not null and market > 0
       and (low  is null or low  <= 0 or market >= low)
       and (high is null or high <= 0 or market <= high)
       and avg_cents > 8 * market
  loop
    delete from public.market_sold_comp_snapshots s
     where s.pokemon_card_image_id = v_pair.card_id
       and s.card_type = v_pair.card_type
       and s.source in ('pokemonpricetracker', 'pokemonpricetracker_history', 'observed');
    get diagnostics n = row_count;
    v_snaps := v_snaps + n;

    delete from public.market_sold_comps c
     where c.pokemon_card_image_id = v_pair.card_id
       and c.card_type = v_pair.card_type;
    get diagnostics n = row_count;
    v_comps := v_comps + n;
  end loop;

  raise notice 'cleanup_reaccumulated_ppt_comps: deleted % comps, % snapshots',
    v_comps, v_snaps;
end $$;
