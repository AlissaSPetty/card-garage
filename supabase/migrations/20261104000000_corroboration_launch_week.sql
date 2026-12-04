-- 20261104000000_corroboration_launch_week.sql
--
-- Price-discovery PR 6 (docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md, B.3):
-- sold-comp TCG corroboration reads `cant_tell` while a card is in presale or
-- launch week (release day 0-7, whole UTC days via price_discovery_phase(),
-- 20261100000000); the outlier queue gets a phase column and the bulk
-- wrong-match RPC refuses launch-week pairs; the observed leg's
-- launch_week_included flag (PR 5, previously in-memory only) is persisted.
--
-- Operator decisions (2026-12-03, final): 6.1 launch week only (presale +
-- days 0-7) -> cant_tell; day 8+ unchanged (38% vs 1-8% disagreement — a
-- later `uncorroborated` is real wrong-match signal). 6.2
-- mark_pricecharting_wrong_match_bulk() SKIPS launch-week pairs
-- (skipped.launch_week); review_sold_comps_bulk() does NOT skip (a verdict is
-- pinned to the value and lapses when the comp changes). Persist the flag.
--
-- 1. market_sold_comps.launch_week_included boolean — nullable, NO default:
--    existing rows read NULL (= not written by the worker since this column).
--    Sole writer: market-sold-comps-queue-worker (invariant #1), via
--    processSoldFinish(). market_sold_comps is anon-readable at the table
--    level (table grants + a `using (true)` select policy) and is in
--    supabase_realtime WITHOUT a column list, so the new column is readable
--    and published with no grant / policy / publication change.
--    DEPLOY ORDER: this migration MUST be applied before the Edge deploy that
--    writes the column — an upsert naming an unknown column fails the item.
--
-- 2. public.sold_comp_corroboration_dated(comp, prices_by_finish, card_type,
--    release, as_of): a DISTINCT name (not an overload — an overload invites
--    ambiguous-call errors). 'cant_tell' when price_discovery_phase(release,
--    false, as_of) is presale / launch_week (the sealed flag only picks the
--    discovery-window length, which launch week does not depend on); else
--    exactly sold_comp_corroboration(). NULL release => NULL phase => CASE
--    WHEN is not true => delegates (undated cards unchanged). Same argument
--    types, IMMUTABLE parallel safe, SECURITY INVOKER and grants as
--    sold_comp_corroboration() (20261086000000): p_as_of is explicit and every
--    callee is immutable; callers pass current_date. Reads no table, so
--    invariant #9 does not apply. The 3-arg immutable functions are NOT
--    edited. Mirrors soldCompCorroboration(..., now) in
--    listing-admin/src/soldCompSource.ts; both pinned to
--    __tests__/fixtures/soldCompCorroborationCases.json (dated cases).
--
-- 3-5. Restated VERBATIM from their latest definitions (plan rule 7), with
--    only the named changes:
--    3. admin_sold_comp_outliers (20261086000000): `corroboration` switches
--       to the wrapper in place (same column, same position); APPENDED
--       price_discovery_phase, launch_week_included, price_discovery_day
--       (the CTEs carry pci.set_release_date / pci.card_number /
--       msc.launch_week_included). Row set, WHERE, ORDER BY and the
--       is_operator() gate (invariant #8) unchanged.
--       admin_sold_comp_outlier_facets' `select *` was expanded at creation,
--       so it is unaffected by appended columns and is not restated.
--    4. due_sold_threshold_alerts() (20261103000000, PR 4's body incl. its
--       launch-week pause): the corroboration call switches to the wrapper.
--       Redundant with the pause, kept so the gate and the displayed class
--       can never disagree. Grant re-asserted as PR 4 did.
--    5. mark_pricecharting_wrong_match_bulk() (20261080000000, still the
--       newest — #120 did not touch it): launch-week skip after the
--       non-PriceCharting skip, reported as skipped.launch_week + a
--       skipped_items entry. SECURITY DEFINER, the direct profiles.is_operator
--       check and the revoke/grant are exactly the source's (invariant #9
--       deliberate client surface).

-- ----- 1. market_sold_comps.launch_week_included ------------------------------

alter table public.market_sold_comps
  add column if not exists launch_week_included boolean;

comment on column public.market_sold_comps.launch_week_included is
  'Price-discovery PR 5/6 (20261104000000). Written by the sold worker on every comp upsert (sole writer, invariant #1): true = the observed leg served this value from its FULL 90-day summary, which still holds presale / launch-week (day 0-7) sales, because the post-launch-week summary (days 8-97 after release) did not clear the leg''s bar (PR 5 fallback, operator decision 5.2); false = any other worker write (post-launch observed summary, an observed comp outside days 8-97, PriceCharting, Browse estimate, an empty placeholder). It does NOT claim a non-observed source excludes launch-week sales — only that the PR 5 fallback did not fire. A verified-empty recheck keeps the last-known-good value and leaves this flag with it. NULL = not rewritten by the worker since this column was added.';

-- ----- 2. sold_comp_corroboration_dated() --------------------------------------

create or replace function public.sold_comp_corroboration_dated(
  p_comp_cents integer,
  p_prices_by_finish jsonb,
  p_card_type text,
  p_release date,
  p_as_of date
)
returns text
language sql
immutable
parallel safe
as $fn$
  -- A NULL phase (no release date) is not true in CASE WHEN, so it delegates.
  select case
    when public.price_discovery_phase(p_release, false, p_as_of) in ('presale', 'launch_week')
      then 'cant_tell'
    else public.sold_comp_corroboration(p_comp_cents, p_prices_by_finish, p_card_type)
  end;
$fn$;

comment on function public.sold_comp_corroboration_dated(integer, jsonb, text, date, date) is
  'Launch-week-aware TCG corroboration (20261104000000, price-discovery PR 6): cant_tell while price_discovery_phase(p_release, false, p_as_of) is presale or launch_week (release day 0-7), else sold_comp_corroboration(). NULL release => delegates. Never NULL. Callers pass current_date. Gates due_sold_threshold_alerts() and feeds admin_sold_comp_outliers.corroboration. Mirrors soldCompCorroboration(..., now) in listing-admin/src/soldCompSource.ts (__tests__/fixtures/soldCompCorroborationCases.json).';

grant execute on function public.sold_comp_corroboration_dated(integer, jsonb, text, date, date)
  to anon, authenticated, service_role;

-- ----- 3. admin_sold_comp_outliers: wrapper + appended phase columns -----------

create or replace view public.admin_sold_comp_outliers as
 WITH candidate AS (
         SELECT msc.pokemon_card_image_id,
            pci.name AS card_name,
            msc.card_type,
            COALESCE(msc.source, 'legacy'::text) AS source,
            msc.sample_size,
            msc.average_price_cents,
            msc.updated_at,
            pci.tcgplayer_price_cents AS card_level_cents,
            pci.tcgplayer_prices_by_finish AS by_finish,
                CASE msc.card_type::text
                    WHEN 'Holo'::text THEN 'Holofoil'::text
                    WHEN 'Reverse Holo'::text THEN 'Reverse Holofoil'::text
                    ELSE msc.card_type::text
                END AS finish_key,
            pci.card_set,
            pci.set_release_date,
            pci.card_number,
            msc.launch_week_included
           FROM market_sold_comps msc
             JOIN pokemon_card_images pci ON pci.id = msc.pokemon_card_image_id
          WHERE msc.average_price_cents IS NOT NULL AND pci.tcgplayer_price_cents IS NOT NULL AND pci.tcgplayer_price_cents > 0
        ), resolved AS (
         SELECT c.pokemon_card_image_id,
            c.card_name,
            c.card_type,
            c.source,
            c.sample_size,
            c.average_price_cents,
            c.updated_at,
            c.card_level_cents,
            c.by_finish,
            c.finish_key,
            c.card_set,
            c.set_release_date,
            c.card_number,
            c.launch_week_included,
            COALESCE(matched.cents, closest.cents, c.card_level_cents) AS baseline_cents,
            COALESCE(matched.finish, closest.finish, 'card_level'::text) AS baseline_finish
           FROM candidate c
             LEFT JOIN LATERAL ( SELECT ((c.by_finish -> c.finish_key) ->> 'market_cents'::text)::integer AS cents,
                    c.finish_key AS finish
                  WHERE (((c.by_finish -> c.finish_key) ->> 'market_cents'::text)::integer) > 0) matched ON true
             LEFT JOIN LATERAL ( SELECT e.key AS finish,
                    (e.value ->> 'market_cents'::text)::integer AS cents
                   FROM jsonb_each(COALESCE(c.by_finish, '{}'::jsonb)) e(key, value)
                  WHERE ((e.value ->> 'market_cents'::text)::integer) > 0
                  ORDER BY (abs(ln(GREATEST(c.average_price_cents, 1)::numeric / ((e.value ->> 'market_cents'::text)::numeric))))
                 LIMIT 1) closest ON true
        )
 SELECT r.pokemon_card_image_id,
    r.card_name,
    r.card_type,
    r.source,
    r.sample_size,
    r.average_price_cents,
    r.baseline_cents AS tcgplayer_price_cents,
    round(r.average_price_cents::numeric / NULLIF(r.baseline_cents, 0)::numeric, 2) AS price_ratio,
    r.updated_at,
    r.baseline_finish,
    rev.verdict AS review_verdict,
    -- ---- appended by 20261080000000 ----
    r.card_set,
    CASE WHEN r.average_price_cents < r.baseline_cents THEN 'low'::text ELSE 'high'::text END AS side,
    CASE WHEN r.source = 'pricecharting'::text THEN pcm.card_number_mismatch END AS pc_card_number_mismatch,
    CASE WHEN r.source = 'pricecharting'::text THEN pcm.console_name_mismatch END AS pc_console_name_mismatch,
    CASE WHEN r.source = 'pricecharting'::text THEN pcm.low_confidence END AS pc_low_confidence,
    CASE WHEN r.source = 'pricecharting'::text AND pcm.pokemon_card_image_id IS NOT NULL
         THEN pcm.pricecharting_id IS NOT NULL END AS pc_mapping_live,
    -- ---- appended by 20261086000000 ----
    public.sold_comp_corroboration_dated(r.average_price_cents, r.by_finish, r.card_type::text, r.set_release_date, CURRENT_DATE) AS corroboration,
    -- ---- appended by 20261104000000 ----
    public.price_discovery_phase(r.set_release_date, (r.card_number IS NULL OR btrim(r.card_number) = ''::text), CURRENT_DATE) AS price_discovery_phase,
    r.launch_week_included,
    public.price_discovery_day(r.set_release_date, CURRENT_DATE) AS price_discovery_day
   FROM resolved r
     LEFT JOIN sold_comp_reviews rev ON rev.pokemon_card_image_id = r.pokemon_card_image_id AND rev.card_type = r.card_type AND rev.reviewed_average_price_cents = r.average_price_cents
     LEFT JOIN pokemon_card_pricecharting_id pcm ON pcm.pokemon_card_image_id = r.pokemon_card_image_id
  WHERE NOT sold_comp_ratio_ok(r.average_price_cents, r.baseline_cents) AND r.baseline_cents >= public.low_value_price_threshold_cents() AND ( SELECT is_operator() AS is_operator)
  ORDER BY (abs(r.average_price_cents::numeric / NULLIF(r.baseline_cents, 0)::numeric - 1::numeric)) DESC;

comment on view public.admin_sold_comp_outliers is
  'Operator-only (is_operator() predicate, invariant #8): sold comps outside sold_comp_ratio_ok() against their finish''s TCGplayer baseline. review_verdict is null when unreviewed or when the pinned value no longer matches. Appended by 20261080000000: card_set, side (low|high), and the PriceCharting mapping flags pc_card_number_mismatch / pc_console_name_mismatch / pc_low_confidence / pc_mapping_live (NULL unless source = pricecharting). Appended by 20261086000000: corroboration (sold_comp_corroboration() of the comp against its OWN finish''s TCGplayer market -- corroborated | near | uncorroborated | cant_tell; independent of this view''s closest-finish baseline). Appended by 20261104000000: price_discovery_phase (presale | launch_week | discovery | settled, NULL without a release date; price_discovery_phase() of the card''s set_release_date, sealed = blank card_number, as of current_date), launch_week_included (market_sold_comps.launch_week_included), price_discovery_day (day N since release, NULL without a release date); and corroboration now comes from sold_comp_corroboration_dated(), so it reads cant_tell in presale / launch week. Row set, WHERE and ORDER BY unchanged. Counted by run_data_health_digest() for outlier_count.';

-- ----- 4. due_sold_threshold_alerts(): corroboration via the wrapper ----------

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
      -- The launch-week-aware wrapper (20261104000000): cant_tell in presale /
      -- launch week, so this gate and the displayed class never disagree.
      or public.sold_comp_corroboration_dated(
           msc.average_price_cents, c.tcgplayer_prices_by_finish, a.card_type::text,
           c.set_release_date, current_date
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

-- ----- 5. mark_pricecharting_wrong_match_bulk(): launch-week skip --------------

create or replace function public.mark_pricecharting_wrong_match_bulk(
  p_items jsonb,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item record;
  v_source text;
  v_inserted boolean;
  v_n int;
  v_requested int := 0;
  v_processed int := 0;
  v_no_comp int := 0;
  v_not_pc int := 0;
  v_launch_week int := 0;
  v_phase text;
  v_maps_updated int := 0;
  v_maps_inserted int := 0;
  v_snaps int := 0;
  v_skipped jsonb := '[]'::jsonb;
begin
  if coalesce(
       (select p.is_operator from public.profiles p where p.id = (select auth.uid())),
       false
     ) is not true then
    raise exception 'mark_pricecharting_wrong_match_bulk: operator only';
  end if;

  for v_item in
    select i.card_id, i.card_type
      from public.bulk_outlier_review_items(p_items, 'mark_pricecharting_wrong_match_bulk') i
  loop
    v_requested := v_requested + 1;

    select c.source into v_source
      from public.market_sold_comps c
     where c.pokemon_card_image_id = v_item.card_id
       and c.card_type = v_item.card_type
       and c.average_price_cents is not null
     for update;
    if not found then
      v_no_comp := v_no_comp + 1;
      v_skipped := v_skipped || jsonb_build_object(
        'card_id', v_item.card_id, 'card_type', v_item.card_type, 'reason', 'no_comp');
      continue;
    end if;
    if v_source is distinct from 'pricecharting' then
      v_not_pc := v_not_pc + 1;
      v_skipped := v_skipped || jsonb_build_object(
        'card_id', v_item.card_id, 'card_type', v_item.card_type,
        'reason', 'not_pricecharting', 'source', v_source);
      continue;
    end if;
    -- Launch-week skip (20261104000000, price-discovery PR 6, operator
    -- decision 6.2): a wrong match negative-caches the mapping PERMANENTLY, so
    -- it is refused while the card is in presale / launch week (release day
    -- 0-7), where a price disagreement is most likely hype, not a wrong match.
    -- Skipped and reported like the non-PriceCharting skip. Launch week is
    -- type-independent, so is_sealed = false. No card row / no release date
    -- => NULL phase => `in` is not true => not skipped (unchanged behaviour).
    v_phase := null;
    select public.price_discovery_phase(pci.set_release_date, false, current_date)
      into v_phase
      from public.pokemon_card_images pci
     where pci.id = v_item.card_id;
    if v_phase in ('presale', 'launch_week') then
      v_launch_week := v_launch_week + 1;
      v_skipped := v_skipped || jsonb_build_object(
        'card_id', v_item.card_id, 'card_type', v_item.card_type,
        'reason', 'launch_week', 'phase', v_phase);
      continue;
    end if;

    -- 1. Negative-cache the mapping. Only the id and resolved_at change:
    --    search_query / matched_name / console_name / the three flags stay as
    --    the audit trail of what was wrongly matched (20261075000000 /
    --    20261079000000 convention). A card with no mapping row (an orphan
    --    comp) gets a NULL row, so the worker never searches it again.
    insert into public.pokemon_card_pricecharting_id as m
           (pokemon_card_image_id, pricecharting_id, resolved_at)
    values (v_item.card_id, null, now())
    on conflict (pokemon_card_image_id) do update
       set pricecharting_id = null,
           resolved_at      = now()
    returning (xmax = 0) into v_inserted;
    if v_inserted then
      v_maps_inserted := v_maps_inserted + 1;
    else
      v_maps_updated := v_maps_updated + 1;
    end if;

    -- 2. Every PriceCharting snapshot of the CARD (any finish — the mapping is
    --    per card, so every PriceCharting price it produced came from it).
    delete from public.market_sold_comp_snapshots s
     where s.pokemon_card_image_id = v_item.card_id
       and s.source = 'pricecharting';
    get diagnostics v_n = row_count;
    v_snaps := v_snaps + v_n;

    -- 3. The verdict + the comp delete, through the one review path so the
    --    pin / reviewer / reviewed_source are exactly review_sold_comp's.
    perform public.review_sold_comp(
      v_item.card_id, v_item.card_type, 'bad_data',
      coalesce(p_note, 'wrong match: PriceCharting mapping negative-cached'));
    v_processed := v_processed + 1;
  end loop;

  return jsonb_build_object(
    'requested', v_requested,
    'processed', v_processed,
    'mappings_negative_cached', v_maps_updated + v_maps_inserted,
    'mappings_inserted', v_maps_inserted,
    'snapshots_deleted', v_snaps,
    'comps_deleted', v_processed,
    'skipped', jsonb_build_object('no_comp', v_no_comp, 'not_pricecharting', v_not_pc,
                                  'launch_week', v_launch_week),
    'skipped_items', v_skipped
  );
end;
$$;

comment on function public.mark_pricecharting_wrong_match_bulk(jsonb, text) is
  'Operator-only (20261080000000): for each (card_id, card_type) whose comp source is pricecharting — negative-cache the card''s PriceCharting mapping (id NULL, audit columns kept, NULL row inserted if none), delete the card''s pricecharting snapshots, then record bad_data via review_sold_comp() (which deletes the comp). Non-PriceCharting and comp-less pairs are skipped and reported, and so (20261104000000) are pairs whose card is in presale / launch week (skipped.launch_week) — a permanent negative-cache must not rest on a hype-week price disagreement. Capped at bulk_outlier_review_cap(); an empty list is refused. Deliberate invariant-#9 client surface (internal profiles.is_operator check).';

revoke execute on function public.mark_pricecharting_wrong_match_bulk(jsonb, text) from public, anon;
grant execute on function public.mark_pricecharting_wrong_match_bulk(jsonb, text) to authenticated, service_role;
