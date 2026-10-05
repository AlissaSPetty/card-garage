-- ---------------------------------------------------------------------------
-- One-off data correction (data-audit PR 4): remove PriceCharting sold comps
-- that belong to the WRONG product, and negative-cache the mappings that
-- produced them so the next pass cannot re-store them.
-- ---------------------------------------------------------------------------
-- Plan + operator decisions: docs/DATA_AUDIT_FIX_PLAN.md, "PR 4" and the
-- 2026-09-28 PR 4 entries of the "Operator decisions log". Paired, in the same
-- PR, with the matcher's wrong-game guard (priceChartingGameMatches() in
-- supabase/functions/_shared/listing/pokemon_price_charting.ts), which stops
-- NEW non-Pokémon mappings — a cleanup without the guard would just let the
-- next search re-create them.
--
-- WHY. PriceCharting resolves a card to a product ONCE (top-1 full-text hit,
-- cached in pokemon_card_pricecharting_id) and its comps deliberately bypass
-- the TCG-ratio write guard (CLAUDE.md, PriceCharting row, point 1). So a wrong
-- top-1 pick is stored, refreshed daily and displayed forever, and nothing
-- downstream removes it: no-overwrite semantics keep the stored value, and the
-- read-time "under review" dim and the 20261061000000 deal cap only hide it.
-- Measured on prod 2026-10-05 (read-only): 413 cards with a PriceCharting comp
-- > 8x a self-consistent TCGplayer baseline, and 185 mappings whose
-- console-name is not a Pokémon product at all (Nintendo DS games, "Comic
-- Books Pokemon Adventures", Yu-Gi-Oh!, Dragon Ball, Marvel …), 119 of them
-- with a stored comp; 43 cards are in both sets. 555 cards / 489 comps /
-- 1,299 snapshot rows in total.
--
-- SELECTION — two reasons, UNIONed per card (operator decisions 2026-09-28):
--
--   (1) GROSS: a source='pricecharting' comp whose average_price_cents is
--       > 8x the TCGplayer baseline, using EXACTLY the 20261017000000 baseline
--       rule:
--         * per-finish market_cents from tcgplayer_prices_by_finish (Holo ->
--           'Holofoil', Reverse Holo -> 'Reverse Holofoil', else the finish
--           name), falling back to the card-level tcgplayer_price_cents when
--           that finish has no per-finish market price;
--         * SELF-CONSISTENT baselines only — market inside its own low..high
--           (low/high apply only to a real per-finish detail; the card-level
--           fallback has no range). Against a self-contradictory baseline TCG's
--           own number is the suspect one, so those comps are KEPT (36 on prod
--           at authoring time) and stay visible in the operator views;
--         * NO flag requirement — gross rows with zero match-quality flags are
--           deleted too (operator decision, gates 1/2).
--       One deliberate difference from 20261017000000: that migration required
--       sample_size > 0. PriceCharting comps carry sample_size NULL by design
--       (the API publishes no count — 20261050000000), so the predicate here is
--       `average_price_cents is not null` instead.
--
--   (2) NON-POKÉMON: every mapping (pricecharting_id not null) whose stored
--       console_name is present and does NOT start with "Pokemon"/"Pokémon"
--       (case-insensitive, followed by whitespace or end of string), at ANY
--       ratio and whether or not the card has a TCGplayer price. This is the
--       SQL twin of PRICECHARTING_GAME_CONSOLE_PREFIXES.pokemon for a ONE-OFF
--       selection only — THIS SELECTION IS POKÉMON-SPECIFIC ON PURPOSE because
--       the catalog is Pokémon-only today. The ongoing guard is game-agnostic
--       (priceChartingGameMatches(consoleName, expectedGame)); do not copy this
--       regex into new code. It is a PREFIX rule so that "Comic Books Pokemon
--       Adventures" (22 mappings) is selected. Mappings with NO console_name
--       (98 legacy rows resolved before 20261053000000 added the column) carry
--       no game evidence and are NOT selected.
--
-- Deliberately NOT touched, and a later round must not widen this:
--   * the 4x–8x band — CLAUDE.md: "a future round must not widen the floor";
--   * self-contradictory baselines (above);
--   * the PriceCharting LOW side (< 0.5x TCG) — measure-only in this PR;
--   * the TCG-ratio WRITE guard stays OFF the PriceCharting path.
--
-- WHAT IT DOES, in this order, for every selected card:
--   1. NEGATIVE-CACHE the mapping FIRST: pricecharting_id = NULL, row KEPT
--      (three-state contract, 20261048000000: row + NULL id = "searched,
--      nothing matched", honoured forever — the worker never re-searches, and
--      market_sold_enqueue_pricecharting_mapped() stops enqueueing it).
--      Inside one transaction the order is not observable to other sessions;
--      it follows the plan so that if these steps are ever split, the mapping
--      is closed before the value is removed. matched_name / console_name
--      are KEPT as the audit trail of what was rejected (they are only read for
--      operator visibility; nothing branches on them when the id is NULL), and
--      resolved_at is set to now() so these rows are identifiable later. The
--      mapping table is PER CARD, so many cards sharing one PriceCharting id is
--      fine: only the selected cards' rows are nulled; another card mapped to
--      the same product keeps its mapping unless it is selected on its own.
--      A selected card with NO mapping row (7 at authoring time — a mapping
--      deleted after its comp was written) gets a fresh NULL row, so it is not
--      re-searched into the same comp.
--   2. DELETE its source='pricecharting' rows from market_sold_comp_snapshots
--      (keyed by pokemon_card_image_id + source; ALL finishes, because the
--      mapping is per card and every value it produced came from the same
--      wrong product), so card_price_history stops forward-filling them.
--      Snapshots go before comps because the snapshot FK to the comp is
--      ON DELETE SET NULL, not CASCADE.
--   3. DELETE its source='pricecharting' rows from market_sold_comps. Other
--      sources' comps and snapshots on the same card are untouched.
-- The card then falls through observed -> PPT -> Browse on its next refresh.
--
-- market_sold_comps is single-writer (queue worker, invariant #1); this is the
-- sanctioned migration-borne one-off correction (precedents 20260702150000,
-- 20260720000000, 20261017000000, 20261019000000, 20261025000000). It writes
-- NO value — it only removes values and records "no match".
--
-- Properties: self-selecting (no hardcoded ids — the deletion list in the PR
-- description is the authoring-time snapshot of this same selection),
-- data-only (no schema / function / cron change), and no-op-safe (re-running
-- selects only what newly matches). Known window: a worker run that read a
-- mapping before this commits could still write one comp after it; the 48 h
-- post-apply check in the plan ("deleted cards have not re-acquired a
-- pricecharting comp") catches that.
-- ---------------------------------------------------------------------------

do $$
declare
  v_ids   uuid[];
  v_gross int;
  v_game  int;
  v_maps  int;
  v_snaps int;
  v_comps int;
begin
  with pc_comp as (
    select msc.pokemon_card_image_id as card_id,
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
     where msc.source = 'pricecharting'
       and msc.average_price_cents is not null
  ),
  resolved as (
    select c.card_id, c.avg_cents,
           coalesce(
             (c.bf -> c.finish_key ->> 'market_cents')::numeric,
             c.card_cents::numeric
           ) as market,
           case when (c.bf -> c.finish_key ->> 'market_cents') is not null
                then (c.bf -> c.finish_key ->> 'low_cents')::numeric end as low,
           case when (c.bf -> c.finish_key ->> 'market_cents') is not null
                then (c.bf -> c.finish_key ->> 'high_cents')::numeric end as high
      from pc_comp c
  ),
  gross as (
    select distinct card_id
      from resolved
     where market is not null and market > 0
       and (low  is null or low  <= 0 or market >= low)
       and (high is null or high <= 0 or market <= high)
       and avg_cents > 8 * market
  ),
  non_game as (
    select m.pokemon_card_image_id as card_id
      from public.pokemon_card_pricecharting_id m
     where m.pricecharting_id is not null
       and nullif(btrim(m.console_name), '') is not null
       and normalize(btrim(m.console_name), NFC) !~* '^pok[eé]mon([[:space:]]|$)'
  )
  select array(select card_id from gross union select card_id from non_game),
         (select count(*) from gross),
         (select count(*) from non_game)
    into v_ids, v_gross, v_game;

  -- 1. Negative-cache first (row kept / created, id NULL).
  insert into public.pokemon_card_pricecharting_id as m
         (pokemon_card_image_id, pricecharting_id, resolved_at)
  select id, null, now() from unnest(v_ids) as t(id)
  on conflict (pokemon_card_image_id) do update
     set pricecharting_id = null,
         resolved_at      = now();
  get diagnostics v_maps = row_count;

  -- 2. Snapshots (FK to the comp is ON DELETE SET NULL, so delete explicitly).
  delete from public.market_sold_comp_snapshots s
   where s.pokemon_card_image_id = any (v_ids)
     and s.source = 'pricecharting';
  get diagnostics v_snaps = row_count;

  -- 3. The comps themselves.
  delete from public.market_sold_comps c
   where c.pokemon_card_image_id = any (v_ids)
     and c.source = 'pricecharting';
  get diagnostics v_comps = row_count;

  raise notice 'cleanup_wrong_pricecharting_matches: % cards (% gross, % non-pokemon mappings); negative-cached % mappings; deleted % comps, % snapshots',
    coalesce(array_length(v_ids, 1), 0), v_gross, v_game, v_maps, v_comps, v_snaps;
end $$;
