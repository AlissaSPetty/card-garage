-- ---------------------------------------------------------------------------
-- 20261080000000_bulk_outlier_review.sql
--
-- Data-audit PR 9: the bulk outlier-review tool. Plan + operator decisions:
-- docs/DATA_AUDIT_FIX_PLAN.md, "PR 9" and the 2026-10-11 decisions-log entry.
-- ---------------------------------------------------------------------------
--
-- WHY. admin_sold_comp_outliers held 634 rows on prod after PR 8
-- (2026-10-11): PriceCharting 307 low / 95 high, PPT 33 low / 140 high,
-- browse_estimate 55 low / 1 high, observed 1 low / 2 high. The only review
-- path was review_sold_comp() (20260721000000), one row per click, and for a
-- PriceCharting row it does not even stick: 'bad_data' deletes the comp, the
-- 3-day rotation re-fetches it from the SAME mapping, and the same wrong value
-- comes back (measured 2026-10-11: 38 reviewed rows re-written at an identical
-- value). For PriceCharting the fix is the MAPPING, not the verdict — the
-- mapping is resolve-once (row + NULL id = permanent negative cache), so
-- nulling it is the only thing that stops the next refresh re-creating the
-- comp. This migration adds:
--
--   1. admin_sold_comp_outliers gains APPENDED columns (create or replace view
--      can only add at the end): card_set, side ('low'|'high'), and the three
--      PriceCharting match-quality flags + live-mapping state — the flags are
--      NULL unless the row's source is 'pricecharting' (a mapping flag says
--      nothing about a PPT or Browse comp on the same card). The body is
--      20260930000000's verbatim otherwise: same columns in the same order,
--      same predicate, same ORDER BY. The mapping join is a LEFT JOIN on the
--      mapping table's PK, one row per card, so the row set cannot change —
--      and run_data_health_digest()'s outlier_count, which counts this view,
--      is unaffected.
--   2. admin_sold_comp_outlier_facets: operator-gated SECURITY INVOKER counts
--      per (dimension, label) over the outliers view, so the panel's filter
--      options and per-source totals come from the server (PostgREST caps a
--      response at 1000 rows; the outlier set is not bounded by that).
--   3. review_sold_comps_bulk(items, verdict, note): bulk 'confirmed_correct'
--      / 'bad_data' over a list of (card, finish) pairs, ANY source, by
--      calling review_sold_comp() per pair — so the verdict pin, the reviewer,
--      the same-source snapshot delete and the comp delete are exactly that
--      function's, not a re-implementation.
--   4. mark_pricecharting_wrong_match_bulk(items, note): for each pair whose
--      comp source is 'pricecharting', in this order — (1) negative-cache the
--      mapping (pricecharting_id = NULL; matched_name / console_name / flags
--      kept as the audit trail; a NULL row inserted if the card had none),
--      (2) delete ALL of the card's source='pricecharting' snapshots, (3)
--      record 'bad_data' through review_sold_comp(), which deletes the comp.
--      Same order and same effect per card as 20261079000000. Non-PriceCharting
--      pairs are SKIPPED and reported, never refused wholesale, so a mixed
--      selection cannot do half its work silently.
--
-- Both RPCs: a per-call cap (bulk_outlier_review_cap() = 200, the raw array
-- length — a longer list is refused with an error, never truncated) and an
-- empty list is refused (the brief requires it for 'confirmed_correct'; it is
-- refused for every action because an empty call is always a client bug).
-- They return jsonb counts: requested / processed / skipped by reason / the
-- skipped pairs.
--
-- Operator gate: a DIRECT profiles.is_operator row check on auth.uid(), not
-- is_operator() — inside a SECURITY DEFINER function is_operator()'s role
-- fallback evaluates against the function OWNER and would wave anon through
-- (the 20260721000000 lesson). It runs before every other check, so anon and
-- non-operators learn nothing (not even the cap).
--
-- Invariant #9: both RPCs are deliberate client surfaces with an internal
-- auth check (like review_sold_comp): EXECUTE revoked from public and anon,
-- granted to authenticated (the body gates on is_operator) and service_role.
-- The item parser is internal: revoked from public/anon/authenticated.
--
-- Invariant #1: nothing here writes a comp or a snapshot; it only deletes
-- (the review_sold_comp / 20261079000000 precedent). Known window, same as
-- 20261079000000: a worker run that read the mapping before this commits can
-- still write one PriceCharting comp afterwards; the next review catches it.
-- ---------------------------------------------------------------------------

-- ---- 1. admin_sold_comp_outliers: appended columns -------------------------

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
            pci.card_set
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
         THEN pcm.pricecharting_id IS NOT NULL END AS pc_mapping_live
   FROM resolved r
     LEFT JOIN sold_comp_reviews rev ON rev.pokemon_card_image_id = r.pokemon_card_image_id AND rev.card_type = r.card_type AND rev.reviewed_average_price_cents = r.average_price_cents
     LEFT JOIN pokemon_card_pricecharting_id pcm ON pcm.pokemon_card_image_id = r.pokemon_card_image_id
  WHERE NOT sold_comp_ratio_ok(r.average_price_cents, r.baseline_cents) AND r.baseline_cents >= public.low_value_price_threshold_cents() AND ( SELECT is_operator() AS is_operator)
  ORDER BY (abs(r.average_price_cents::numeric / NULLIF(r.baseline_cents, 0)::numeric - 1::numeric)) DESC;

comment on view public.admin_sold_comp_outliers is
  'Operator-only (is_operator() predicate, invariant #8): sold comps outside sold_comp_ratio_ok() against their finish''s TCGplayer baseline. review_verdict is null when unreviewed or when the pinned value no longer matches. Appended by 20261080000000: card_set, side (low|high), and the PriceCharting mapping flags pc_card_number_mismatch / pc_console_name_mismatch / pc_low_confidence / pc_mapping_live (NULL unless source = pricecharting). Counted by run_data_health_digest() for outlier_count.';

-- ---- 2. Facet counts (server-side aggregation for the panel) ----------------

create or replace view public.admin_sold_comp_outlier_facets
with (security_invoker = true)
as
with o as (
  select * from public.admin_sold_comp_outliers
), f as (
select 'total'::text as dimension, 'all'::text as label, count(*)::int as n from o
union all
select 'source', o.source, count(*)::int from o group by o.source
union all
select 'source_side', o.source || ':' || o.side, count(*)::int from o group by o.source, o.side
union all
select 'review', case when o.review_verdict is null then 'unreviewed' else 'reviewed' end, count(*)::int
  from o group by 2
union all
select 'card_set', coalesce(o.card_set, ''), count(*)::int from o group by o.card_set
union all
select 'pc_flag', fl.flag, count(*)::int
  from o
  cross join lateral (values
    ('card_number_mismatch', o.pc_card_number_mismatch),
    ('console_name_mismatch', o.pc_console_name_mismatch),
    ('low_confidence', o.pc_low_confidence)
  ) as fl(flag, val)
 where fl.val is true
 group by fl.flag
)
-- Explicit gate (invariant #8): the source view already returns no rows to a
-- non-operator, but the 'total' branch would still emit a zero row.
select f.dimension, f.label, f.n
  from f
 where (select public.is_operator());

comment on view public.admin_sold_comp_outlier_facets is
  'Operator-only (security_invoker over the is_operator()-gated admin_sold_comp_outliers): long-format (dimension, label, n) counts — total, source, source:side, review state, card_set, PriceCharting flag — so the admin outlier panel never derives a count from a row-capped client read (20261080000000).';

revoke all on public.admin_sold_comp_outlier_facets from anon;
grant select on public.admin_sold_comp_outlier_facets to authenticated, service_role;

-- ---- 3. Shared cap + item parser --------------------------------------------

create or replace function public.bulk_outlier_review_cap()
returns int
language sql
immutable
parallel safe
as $$ select 200; $$;

comment on function public.bulk_outlier_review_cap() is
  'Per-call cap on the bulk outlier-review RPCs (20261080000000). Mirrored by BULK_OUTLIER_REVIEW_CAP in listing-admin/src/outlierReview.ts — keep the two in sync.';

revoke execute on function public.bulk_outlier_review_cap() from public, anon;
grant execute on function public.bulk_outlier_review_cap() to authenticated, service_role;

-- Parses [{"card_id": uuid, "card_type": finish}, ...] into DISTINCT pairs.
-- Refuses a non-array, an empty array, and an array longer than the cap — the
-- cap is checked on the RAW length so a padded list is refused, not truncated.
create or replace function public.bulk_outlier_review_items(p_items jsonb, p_caller text)
returns table (card_id uuid, card_type public.market_rss_card_type)
language plpgsql
stable
set search_path = public
as $$
declare
  v_len int;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception '%: items must be a JSON array of {card_id, card_type}', p_caller;
  end if;
  v_len := jsonb_array_length(p_items);
  if v_len = 0 then
    raise exception '%: empty list — select at least one row', p_caller;
  end if;
  if v_len > public.bulk_outlier_review_cap() then
    raise exception '%: % rows requested, the per-call cap is % — narrow the filter or submit in batches',
      p_caller, v_len, public.bulk_outlier_review_cap();
  end if;
  return query
    select distinct (e ->> 'card_id')::uuid, (e ->> 'card_type')::public.market_rss_card_type
      from jsonb_array_elements(p_items) e;
end;
$$;

revoke execute on function public.bulk_outlier_review_items(jsonb, text) from public, anon, authenticated;
grant execute on function public.bulk_outlier_review_items(jsonb, text) to service_role;

-- ---- 4. Bulk verdicts (any source) ------------------------------------------

create or replace function public.review_sold_comps_bulk(
  p_items jsonb,
  p_verdict text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item record;
  v_requested int := 0;
  v_processed int := 0;
  v_no_comp int := 0;
  v_skipped jsonb := '[]'::jsonb;
begin
  if coalesce(
       (select p.is_operator from public.profiles p where p.id = (select auth.uid())),
       false
     ) is not true then
    raise exception 'review_sold_comps_bulk: operator only';
  end if;

  if p_verdict is null or p_verdict not in ('confirmed_correct', 'bad_data') then
    raise exception 'review_sold_comps_bulk: invalid verdict %', p_verdict;
  end if;

  for v_item in
    select i.card_id, i.card_type
      from public.bulk_outlier_review_items(p_items, 'review_sold_comps_bulk') i
  loop
    v_requested := v_requested + 1;
    -- Lock the comp so it cannot vanish between this check and the review
    -- (review_sold_comp raises on a missing comp, which would abort the batch).
    perform 1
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

    perform public.review_sold_comp(v_item.card_id, v_item.card_type, p_verdict, p_note);
    v_processed := v_processed + 1;
  end loop;

  return jsonb_build_object(
    'verdict', p_verdict,
    'requested', v_requested,
    'processed', v_processed,
    'skipped', jsonb_build_object('no_comp', v_no_comp),
    'skipped_items', v_skipped
  );
end;
$$;

comment on function public.review_sold_comps_bulk(jsonb, text, text) is
  'Operator-only bulk review (20261080000000): applies review_sold_comp() to each distinct (card_id, card_type) pair in p_items (any source). Capped at bulk_outlier_review_cap() rows; an empty list is refused. Pairs with no priced comp are skipped and reported. For PriceCharting, prefer mark_pricecharting_wrong_match_bulk — a bad_data verdict alone does not stick (the next refresh re-writes the comp from the same mapping).';

revoke execute on function public.review_sold_comps_bulk(jsonb, text, text) from public, anon;
grant execute on function public.review_sold_comps_bulk(jsonb, text, text) to authenticated, service_role;

-- ---- 5. PriceCharting "wrong match" -----------------------------------------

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
    'skipped', jsonb_build_object('no_comp', v_no_comp, 'not_pricecharting', v_not_pc),
    'skipped_items', v_skipped
  );
end;
$$;

comment on function public.mark_pricecharting_wrong_match_bulk(jsonb, text) is
  'Operator-only (20261080000000): for each (card_id, card_type) whose comp source is pricecharting — negative-cache the card''s PriceCharting mapping (id NULL, audit columns kept, NULL row inserted if none), delete the card''s pricecharting snapshots, then record bad_data via review_sold_comp() (which deletes the comp). Non-PriceCharting and comp-less pairs are skipped and reported. Capped at bulk_outlier_review_cap(); an empty list is refused. Deliberate invariant-#9 client surface (internal profiles.is_operator check).';

revoke execute on function public.mark_pricecharting_wrong_match_bulk(jsonb, text) from public, anon;
grant execute on function public.mark_pricecharting_wrong_match_bulk(jsonb, text) to authenticated, service_role;
