-- ---------------------------------------------------------------------------
-- 20261112000000_sealed_unit_identity_cleanup.sql
--
-- sealed-unit-identity — cleanup half (plan: docs/decisions/SEALED_UNIT_IDENTITY_PLAN.md,
-- v3 D4/G3 as amended by v4 V1/V4/V5). One-off data correction.
--
-- APPLY AFTER THE EDGE DEPLOY (v4 V5). The schema half, 20261111000000, goes
-- before it. Applied after the deploy, the worker that could re-create a
-- unit-contaminated estimate is already gone, so the rows removed here cannot
-- come back. Any browse_estimate comp the NEW worker wrote for one of these
-- products between the deploy and this migration is removed too (this
-- selection has no way to tell the two apart). The next pass re-derives it
-- under the new rule; set_of_n is never re-estimated (G2). Apply this
-- promptly after the deploy to keep that window short.
-- ---------------------------------------------------------------------------
--
-- WHAT. Delete every market_sold_comps row with source = 'browse_estimate' on
-- a TIGHT-sealed product (blank card_number, blank rarity, not a code card)
-- whose catalog unit class is case, display or set_of_n. Also delete the
-- source = 'browse_estimate' market_sold_comp_snapshots of those same products.
-- Nothing else is touched: comps from observed / pricecharting, snapshots
-- from any other source, refresh state, the queue.
--
-- WHY. A browse_estimate is the P25 of ACTIVE eBay asking prices that passed
-- the listing-identity rule. Until this workstream that rule had no notion of
-- a sealed UNIT. A single booster box passed under a Booster Box Case, one tin
-- under a "[Set of 3]", 24 packs under a 144-pack case. Measured
-- (read-only, /tmp/sui): stored browse_estimate comps below 0.5x TCG were case
-- 29/69, display 10/16, set_of_n 72/147. #138's G1 keeps last-known-good on
-- identity_insufficient, which would freeze those contaminated values
-- indefinitely. The new rule (unit_mismatch / accessory) stops new ones. This
-- migration removes the ones already stored. G1's "never clears last-known-good"
-- is amended ONLY by this one-off. There is no standing worker clear.
--
-- SELECTION = the SQL twin of sealedCatalogClass() in
-- _shared/listing/sealed_unit_class.ts (catalog class in case | display |
-- set_of_n):
--   tight sealed : coalesce(btrim(card_number),'') = '' and
--                  coalesce(btrim(rarity),'') = '' and name !~* '\mcode card\M'
--   multi gate   : sealedScope().multi — name ~* '\m(case|display|displays)\M'
--                  or 'set of \d+' or '\mbundle of \d+'
--   refinement   : after removing "case file(s)", "pencil case", "on the case",
--                  name ~* '\mcases?\M' (case) / '\mdisplays?\M' (display) /
--                  '\m(set|bundle) of \d+' (set_of_n)
-- Parity was checked on prod 2026-12-09 (read-only): over all 4,870
-- blank-number catalog rows, this SQL and the TypeScript agree on every row
-- (case 284, display 93, set_of_n 264, other 4,229). set_of_n is 264, not the
-- plan's 260: sealedScope() also counts the four older "(Set of 2)" names.
-- __tests__/integration/sealedUnitIdentityCleanup.integration.test.ts
-- re-asserts the parity on a fixture catalog.
--
-- MEASURED ON PROD, 2026-12-09 (read-only, before this migration):
--   comps (source = 'browse_estimate') to delete: 283
--     case 85 (of 284 products), display 17 (of 93), set_of_n 181 (of 264)
--   snapshots (source = 'browse_estimate', same products) to delete: 3,106
--     case 831, display 152, set_of_n 2,123
--   NOT deleted: 266 more browse_estimate snapshots on products of these
--     classes whose CURRENT comp is from another source (921+265+2,186 =
--     3,372 in total). The plan scopes snapshot deletion to the products whose
--     comp is deleted, and that scope is kept here.
--
-- BLAST RADIUS (v2 / v4 V1, V4):
--   * Deals / alerts: none. is_real_sold_source() excludes browse_estimate,
--     so market_deal_finder and the alert evaluator never read these rows.
--   * Sealed dashboard grid: none for case / display. sealed_product_excluded()
--     (20261003000000) already hides Case / Display products from the
--     user-facing grid. The visible effect is on card detail, public price
--     pages and price history (card_price_history drops the deleted snapshots).
--   * Portfolio (V1): blendUnitValueCents() (listing-admin/src/
--     usePortfolioValuation.ts) caps a browse_estimate at TCG, but with NO TCG
--     baseline the estimate stands uncapped. 51 of the 283 comps have no TCG
--     price (and no MSRP): case 16, display 1, set_of_n 34. A collection line
--     on one of those products goes from a (likely contaminated) value to "no
--     value". Accepted as correct.
--   * Realtime emits DELETE for each comp. The page shows "—" until the next
--     pass. That pass is the hourly sealed sweep, as next_sold_refresh_at
--     comes due. set_of_n becomes a verified empty there, with no eBay call
--     (G2).
--
-- FOREIGN KEYS. The only constraint referencing market_sold_comps is
-- market_sold_comp_snapshots_market_sold_comp_id_fkey, ON DELETE SET NULL
-- (20260429120000). Non-browse_estimate snapshots that point at a deleted comp
-- are therefore KEPT, with market_sold_comp_id nulled by the FK. Nothing reads
-- that column. trg_market_sold_comps_last_comp_at recomputes
-- pokemon_card_images.last_sold_comp_at on delete, which is the intended
-- effect. There is no refresh-state dependency: pokemon_card_market_refresh is
-- keyed by card and is not touched.
--
-- CONCURRENCY (same shape as 20261084000000). The target comps are locked
-- FOR UPDATE by the statement that captures their ids, and stay locked until
-- commit. A concurrent worker upsert waits, then finds the row gone and
-- inserts a fresh comp. The delete re-checks source = 'browse_estimate'. The
-- migration raises, rolling back everything, unless it deleted exactly the
-- locked set.
--
-- INVARIANT #1. market_sold_comps is single-writer (the queue worker). An
-- operator cleanup migration is the established exception (precedents
-- 20261079000000:313-324 and 20261017000000:100-112, which delete the comps
-- AND their snapshots, and 20261084000000). This one writes no value. It only
-- removes values, and the worker stays the only comp writer.
--
-- Properties: self-selecting (no hardcoded ids; the counts above are the
-- authoring-time snapshot of the same selection), data-only (no table,
-- function, grant or cron change; invariant #9 untouched), no-op-safe
-- (re-running finds nothing to delete).
-- ---------------------------------------------------------------------------
do $$
declare
  v_comp_ids  uuid[];
  v_card_ids  uuid[];
  v_snaps     int;
  v_comps     int;
begin
  -- 0. Targets: lock + capture in one statement (see CONCURRENCY).
  with targets as (
    select c.id, c.pokemon_card_image_id
      from public.market_sold_comps c
      join public.pokemon_card_images pci on pci.id = c.pokemon_card_image_id
     where c.source = 'browse_estimate'
       -- >>> sealed unit class predicate (twin of sealedCatalogClass(): case | display | set_of_n)
       and coalesce(btrim(pci.card_number), '') = ''
       and coalesce(btrim(pci.rarity), '') = ''
       and pci.name !~* '\mcode card\M'
       and (pci.name ~* '\m(case|display|displays)\M'
            or pci.name ~* 'set of \d+'
            or pci.name ~* '\mbundle of \d+')
       and regexp_replace(pci.name, '\mcase\s+files?\M|\mpencil\s+case\M|\mon the case\M', ' ', 'gi')
           ~* '\mcases?\M|\mdisplays?\M|\m(set|bundle) of \d+'
       -- <<< sealed unit class predicate
       for update of c
  )
  select coalesce(array_agg(t.id), '{}'),
         coalesce(array_agg(distinct t.pokemon_card_image_id), '{}')
    into v_comp_ids, v_card_ids
    from targets t;

  -- 1. The same products' browse_estimate snapshots (card_price_history).
  delete from public.market_sold_comp_snapshots s
   where s.source = 'browse_estimate'
     and s.pokemon_card_image_id = any (v_card_ids);
  get diagnostics v_snaps = row_count;

  -- 2. The comps.
  delete from public.market_sold_comps c
   where c.id = any (v_comp_ids)
     and c.source = 'browse_estimate';
  get diagnostics v_comps = row_count;

  if v_comps <> coalesce(array_length(v_comp_ids, 1), 0) then
    raise exception 'sealed_unit_identity_cleanup: locked % comps but deleted %',
      coalesce(array_length(v_comp_ids, 1), 0), v_comps;
  end if;

  raise notice 'sealed_unit_identity_cleanup: deleted % browse_estimate comps on % products, % browse_estimate snapshots',
    v_comps, coalesce(array_length(v_card_ids, 1), 0), v_snaps;
end $$;
