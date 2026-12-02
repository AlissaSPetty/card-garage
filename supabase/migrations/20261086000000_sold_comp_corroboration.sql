-- 20261086000000_sold_comp_corroboration.sql
--
-- Workstream sold-source-corroboration, Part 1 (operator-approved design,
-- 2026-12-01): TCGplayer's per-finish market price as the corroborating second
-- opinion on a raw sold comp. TCGplayer's market price is derived from
-- completed TCGplayer sales, so it is an independent sales-based reference;
-- PriceCharting is otherwise the only third-party raw sold source since PPT
-- went graded-only (20261084000000).
--
-- 1. public.sold_comp_corroboration_class(comp, market, high) and
--    public.sold_comp_corroboration(comp, prices_by_finish, card_type): the ONE
--    SQL definition of the rule (prod-measured by the lead as rule "REC").
--    Returns 'corroborated' | 'near' | 'uncorroborated' | 'cant_tell', never
--    NULL.
--      Baseline: the comp's OWN finish detail in tcgplayer_prices_by_finish,
--      the first alias key with a price detail -- the same aliasing and the
--      same "any of market/low/high/direct" test as
--      tcgplayer_primary_price_cents() (20260923000000). NO fallback to
--      another finish or to the card-level scalar.
--      cant_tell: no comp > 0; no market_cents > 0 (covers basis
--      low / direct / legacy / none); market > high_cents when high > 0;
--      market < low_value_price_threshold_cents() (99c). market < low_cents
--      IS judged (deliberately unlike tcgBaselineSelfConsistent).
--      r = comp / market; bands keyed on the market (< 500 / < 2000 /
--      < 10000 / < 50000 cents):
--        corroborated   r >= 0.67 | 0.67 | 0.6 | 0.5 | 0.4
--                       and r <= 1.75 (market < $5) else 1.5
--        uncorroborated r <  0.5  | 0.5  | 0.4 | 0.33 | 0.25
--                       or  r >  2.5  (market < $5) else 2
--        near           otherwise.
--    SYNC CONTRACT with soldCompCorroboration() / soldCompCorroborationFrom
--    Cents() in listing-admin/src/soldCompSource.ts. Both copies are pinned to
--    __tests__/fixtures/soldCompCorroborationCases.json (Jest for the TS copy,
--    __tests__/integration/soldCompCorroboration.integration.test.ts for this
--    one). No Edge copy: the portfolio blend deliberately does not use it.
--    IMMUTABLE + SECURITY INVOKER, reads no table: invariant #9 does not apply
--    (same posture as low_value_price_threshold_cents(), 20260930000000).
--    Non-numeric JSON values are treated as absent rather than cast, so a
--    malformed detail can never raise inside due_sold_threshold_alerts().
--
-- 2. due_sold_threshold_alerts() restated from its latest definition
--    (20261074000000; prod body verified identical 2026-12-01) VERBATIM except
--    ONE predicate: the cheap-inflated PPT gate is replaced by
--      and (msc.source = 'observed'
--           or public.sold_comp_corroboration(msc.average_price_cents,
--                c.tcgplayer_prices_by_finish, a.card_type::text) <> 'uncorroborated')
--    An uncorroborated comp never fires a sold_above / sold_below alert,
--    EXCEPT an observed comp (our own qty_delta sales -- operator decision
--    2026-12-01, PR #120: exempt from the consequences); near and cant_tell
--    still fire. The class itself is source-agnostic. RETURNS TABLE shape unchanged, so
--    `create or replace` keeps the grants (service_role re-asserted anyway).
--
-- 3. admin_sold_comp_outliers restated from its latest definition
--    (20261080000000) with ONE appended column, `corroboration` (the rule above
--    for the row's comp on its own finish). The row set, column order, WHERE
--    and ORDER BY are unchanged, so run_data_health_digest()'s outlier count and
--    admin_sold_comp_outlier_facets (whose `select *` was expanded when it was
--    created) are unaffected. NOTE the view's own baseline (closest-finish /
--    card-level fallback) is NOT the corroboration baseline (own finish only),
--    so an outlier row can legitimately read cant_tell.
--
-- Not changed: the write guard, sold_comp_ratio_ok(), market_deal_finder, the
-- portfolio blend and its portfolio-snapshot mirror. Retiring the now-unused
-- ppt_cheap_inflated() is 20261087000000.
--
-- Prod before/after counts: docs/COMPLETED_FEATURES.md (sold-source
-- corroboration entry).

-- ----- 1. The rule ------------------------------------------------------------

create or replace function public.sold_comp_corroboration_class(
  p_comp_cents integer,
  p_market_cents integer,
  p_high_cents integer
)
returns text
language sql
immutable
parallel safe
as $fn$
  -- Divided, in exact numeric: an integer cents ratio sitting exactly on a
  -- decimal edge (268 / 400 = 0.67) compares equal to it. The TS copy divides
  -- too (IEEE division is correctly rounded, so it lands on the same edge).
  select case
    when p_comp_cents is null or p_comp_cents <= 0 then 'cant_tell'
    when p_market_cents is null or p_market_cents <= 0 then 'cant_tell'
    when p_high_cents > 0 and p_market_cents > p_high_cents then 'cant_tell'
    when p_market_cents < public.low_value_price_threshold_cents() then 'cant_tell'
    when b.r >= b.low_corr and b.r <= b.high_corr then 'corroborated'
    when b.r < b.low_unc or b.r > b.high_unc then 'uncorroborated'
    else 'near'
  end
  from (
    select
      p_comp_cents::numeric / nullif(p_market_cents, 0)::numeric as r,
      case when p_market_cents < 2000 then 0.67
           when p_market_cents < 10000 then 0.6
           when p_market_cents < 50000 then 0.5
           else 0.4 end as low_corr,
      case when p_market_cents < 2000 then 0.5
           when p_market_cents < 10000 then 0.4
           when p_market_cents < 50000 then 0.33
           else 0.25 end as low_unc,
      case when p_market_cents < 500 then 1.75 else 1.5 end as high_corr,
      case when p_market_cents < 500 then 2.5 else 2 end as high_unc
  ) b;
$fn$;

comment on function public.sold_comp_corroboration_class(integer, integer, integer) is
  'TCG-corroboration class of a sold comp against resolved TCGplayer figures '
  '(market_cents, high_cents of the comp''s own finish): corroborated | near | '
  'uncorroborated | cant_tell, never NULL. Bands keyed on market; see '
  '20261086000000. Mirrors soldCompCorroborationFromCents() in '
  'listing-admin/src/soldCompSource.ts -- keep the two in sync '
  '(__tests__/fixtures/soldCompCorroborationCases.json).';

grant execute on function public.sold_comp_corroboration_class(integer, integer, integer)
  to anon, authenticated, service_role;

create or replace function public.sold_comp_corroboration(
  p_comp_cents integer,
  p_prices_by_finish jsonb,
  p_card_type text
)
returns text
language sql
immutable
parallel safe
as $fn$
  select public.sold_comp_corroboration_class(
    p_comp_cents,
    case when jsonb_typeof(d.detail -> 'market_cents') = 'number'
         then round((d.detail ->> 'market_cents')::numeric)::integer end,
    case when jsonb_typeof(d.detail -> 'high_cents') = 'number'
         then round((d.detail ->> 'high_cents')::numeric)::integer end
  )
  from (select 1) as one
  left join lateral (
    select p_prices_by_finish -> k.key as detail
      from unnest(case p_card_type
             when 'Normal' then array['Normal', 'normal']
             when 'Holo' then array['Holofoil', 'Holo', 'holofoil']
             when 'Reverse Holo' then array['Reverse Holofoil', 'Reverse Holo', 'reverse holofoil']
             else array[]::text[]
           end) with ordinality as k(key, ord)
     where jsonb_typeof(p_prices_by_finish -> k.key) = 'object'
       and (   (p_prices_by_finish -> k.key ->> 'market_cents') is not null
            or (p_prices_by_finish -> k.key ->> 'low_cents') is not null
            or (p_prices_by_finish -> k.key ->> 'high_cents') is not null
            or (p_prices_by_finish -> k.key ->> 'direct_cents') is not null)
     order by k.ord
     limit 1
  ) d on true;
$fn$;

comment on function public.sold_comp_corroboration(integer, jsonb, text) is
  'TCG-corroboration class of a sold comp (comp_cents, card_type) against its '
  'card''s tcgplayer_prices_by_finish: the comp''s OWN finish detail only (first '
  'alias key with a price detail, same aliasing as tcgplayer_primary_price_cents), '
  'no cross-finish or card-level fallback. corroborated | near | uncorroborated | '
  'cant_tell, never NULL. Gates due_sold_threshold_alerts() and feeds '
  'admin_sold_comp_outliers.corroboration (20261086000000). Mirrors '
  'soldCompCorroboration() in listing-admin/src/soldCompSource.ts.';

grant execute on function public.sold_comp_corroboration(integer, jsonb, text)
  to anon, authenticated, service_role;

-- ----- 2. due_sold_threshold_alerts(): exclude uncorroborated comps ------------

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

-- ----- 3. admin_sold_comp_outliers: appended `corroboration` -------------------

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
         THEN pcm.pricecharting_id IS NOT NULL END AS pc_mapping_live,
    -- ---- appended by 20261086000000 ----
    public.sold_comp_corroboration(r.average_price_cents, r.by_finish, r.card_type::text) AS corroboration
   FROM resolved r
     LEFT JOIN sold_comp_reviews rev ON rev.pokemon_card_image_id = r.pokemon_card_image_id AND rev.card_type = r.card_type AND rev.reviewed_average_price_cents = r.average_price_cents
     LEFT JOIN pokemon_card_pricecharting_id pcm ON pcm.pokemon_card_image_id = r.pokemon_card_image_id
  WHERE NOT sold_comp_ratio_ok(r.average_price_cents, r.baseline_cents) AND r.baseline_cents >= public.low_value_price_threshold_cents() AND ( SELECT is_operator() AS is_operator)
  ORDER BY (abs(r.average_price_cents::numeric / NULLIF(r.baseline_cents, 0)::numeric - 1::numeric)) DESC;

comment on view public.admin_sold_comp_outliers is
  'Operator-only (is_operator() predicate, invariant #8): sold comps outside sold_comp_ratio_ok() against their finish''s TCGplayer baseline. review_verdict is null when unreviewed or when the pinned value no longer matches. Appended by 20261080000000: card_set, side (low|high), and the PriceCharting mapping flags pc_card_number_mismatch / pc_console_name_mismatch / pc_low_confidence / pc_mapping_live (NULL unless source = pricecharting). Appended by 20261086000000: corroboration (sold_comp_corroboration() of the comp against its OWN finish''s TCGplayer market -- corroborated | near | uncorroborated | cant_tell; independent of this view''s closest-finish baseline). Counted by run_data_health_digest() for outlier_count.';
