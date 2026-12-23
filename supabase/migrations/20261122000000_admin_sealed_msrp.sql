-- Operator surface for sealed MSRPs: the "Sealed MSRPs" panel on /admin
-- (workstream `sealed-msrp-admin`). Builds on 20261120000000 (provenance,
-- defaults, overrides) and 20261121000000 (displays); neither is changed.
--
-- WHY: 403 of 2,721 sealed products have an MSRP on prod (2026-12-22) and every
-- correction needs SQL. The operator needs to price one product, or filter to a
-- group and set one price for all of it. Accuracy matters beyond display:
-- sealedSoldBaselineCents() uses retail_price_cents as the sold-comp guard
-- baseline for a sealed product with no TCGplayer price.
--
-- WHAT
--   1. admin_sealed_msrp: one row per product in pokemon_sealed_products_browse
--      (joined, so membership cannot drift), plus provenance, era and status.
--   2. admin_sealed_msrp_counts: product counts per (era, category, status).
--      At most a few hundred rows, so every filter count and coverage figure is
--      a sum of server counts, never the length of a row-capped read.
--   3. admin_sealed_msrp_bulk(ids, action, cents, overwrite): the only write
--      path. Actions, per product:
--        set    value = p_cents, source = 'manual' written EXPLICITLY, so
--               confirming a default at its own value still turns it into a
--               protected manual value. Removes a NULL-cents override.
--               Hand-entered values (manual, or a priced override row) are
--               skipped unless p_overwrite_manual.
--        clear  back to the automatic value: drops the manual value and a
--               NULL-cents override, then runs the refresh.
--        blank  "this product has no MSRP": drops the manual value, stores a
--               NULL-cents override, then runs the refresh.
--      Override rows WITH a price (none on prod) rank below manual, so `set`
--      with overwrite leaves the row in place underneath and `clear` falls back
--      to it; `blank` replaces its price with NULL.
--
-- The refresh is refresh_sealed_retail_price_defaults(), catalog-wide: it also
-- applies any default/override edits made by SQL since the last cron run.
--
-- Operator gate: a DIRECT profiles.is_operator check on auth.uid(), run before
-- every other check. Not is_operator(): inside SECURITY DEFINER its role
-- fallback evaluates as the function owner and would let anon through (see
-- 20261080000000). A service_role call has no auth.uid() and is refused too.

-- ---------------------------------------------------------------------------
-- 1. Rows
-- ---------------------------------------------------------------------------
create or replace view public.admin_sealed_msrp
with (security_invoker = true) as
select
  b.id,
  b.tcgplayer_product_id,
  b.name,
  b.card_set,
  b.category,
  b.set_release_date,
  -- Same anchors as sealed_retail_price_default.effective_from.
  case
    when b.set_release_date is null            then 'undated'
    when b.set_release_date >= date '2023-03-31' then 'sv_me'
    when b.set_release_date >= date '2020-02-07' then 'swsh'
    else 'older'
  end as era,
  b.tcgplayer_price_cents,
  p.retail_price_cents,
  p.retail_price_source,
  -- What readers see now. An override row written by SQL shows up here once the
  -- refresh has applied it.
  case
    when p.retail_price_source = 'override' and p.retail_price_cents is null then 'blanked'
    when p.retail_price_cents is null             then 'missing'
    when p.retail_price_source = 'type_default'   then 'estimate'
    when p.retail_price_source = 'manual'         then 'manual'
    when p.retail_price_source = 'override'       then 'override'
    else 'feed' -- feed:<name>, reserved; no writer today
  end as status
from public.pokemon_sealed_products_browse b
join public.pokemon_card_images p on p.id = b.id
where (select public.is_operator());

comment on view public.admin_sealed_msrp is
  'Operator-only (is_operator() predicate, invariant #8): every product in pokemon_sealed_products_browse with its MSRP, provenance, era (sv_me | swsh | older | undated) and status (missing | estimate | manual | override | blanked | feed). Read by the /admin Sealed MSRPs panel; written through admin_sealed_msrp_bulk(). See 20261122000000.';

revoke all on public.admin_sealed_msrp from anon, authenticated;
grant select on public.admin_sealed_msrp to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Counts
-- ---------------------------------------------------------------------------
create or replace view public.admin_sealed_msrp_counts
with (security_invoker = true) as
select era, category, status, count(*)::int as n
  from public.admin_sealed_msrp
 group by era, category, status;

comment on view public.admin_sealed_msrp_counts is
  'Operator-only (security_invoker over admin_sealed_msrp): product counts per (era, category, status). The panel sums these for coverage and filter counts. See 20261122000000.';

revoke all on public.admin_sealed_msrp_counts from anon, authenticated;
grant select on public.admin_sealed_msrp_counts to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Writes
-- ---------------------------------------------------------------------------
create or replace function public.admin_sealed_msrp_bulk(
  p_card_ids         uuid[],
  p_action           text,
  p_cents            integer default null,
  p_overwrite_manual boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_cap constant int := 200; -- mirrored by SEALED_MSRP_BULK_CAP in sealedMsrpAdmin.ts
  v_id            uuid;
  v_product_id    bigint;
  v_cents         integer;
  v_source        text;
  v_null_override boolean;
  v_reason        text;
  v_requested     int := 0;
  v_processed     int := 0;
  v_skipped       jsonb := '{"hand_entered": 0, "not_sealed": 0, "unchanged": 0}'::jsonb;
  v_skipped_items jsonb := '[]'::jsonb;
begin
  if coalesce(
       (select p.is_operator from public.profiles p where p.id = (select auth.uid())),
       false
     ) is not true then
    raise exception 'admin_sealed_msrp_bulk: operator only';
  end if;

  if p_action is null or p_action not in ('set', 'clear', 'blank') then
    raise exception 'admin_sealed_msrp_bulk: invalid action %', p_action;
  end if;
  if p_action = 'set' and (p_cents is null or p_cents not between 1 and 1000000) then
    raise exception 'admin_sealed_msrp_bulk: price must be between 1 and 1000000 cents, got %', p_cents;
  end if;
  if p_action <> 'set' and p_cents is not null then
    raise exception 'admin_sealed_msrp_bulk: % takes no price', p_action;
  end if;
  -- Raw length, duplicates included: an over-long list is refused, not truncated.
  if coalesce(cardinality(p_card_ids), 0) = 0 then
    raise exception 'admin_sealed_msrp_bulk: empty list, select at least one product';
  end if;
  if cardinality(p_card_ids) > c_cap then
    raise exception 'admin_sealed_msrp_bulk: % products requested, the per-call cap is %',
      cardinality(p_card_ids), c_cap;
  end if;

  -- One panel write at a time: two concurrent calls could otherwise deadlock
  -- (the refresh updates rows in no fixed order), or a refresh could write back
  -- a value derived before the other call's manual price landed.
  perform pg_advisory_xact_lock(hashtext('admin_sealed_msrp_bulk'));

  for v_id in select distinct u from unnest(p_card_ids) u order by u loop
    v_requested := v_requested + 1;
    v_reason := null;

    if not exists (select 1 from public.pokemon_sealed_products_browse b where b.id = v_id) then
      v_reason := 'not_sealed';
    else
      select p.tcgplayer_product_id, p.retail_price_cents, p.retail_price_source
        into v_product_id, v_cents, v_source
        from public.pokemon_card_images p
       where p.id = v_id
         for update;
      v_null_override := exists (
        select 1 from public.sealed_retail_price_override o
         where o.tcgplayer_product_id = v_product_id and o.retail_price_cents is null);

      if p_action = 'set' then
        if v_source = 'manual' and v_cents = p_cents then
          v_reason := 'unchanged';
        elsif v_cents is not null and v_source in ('manual', 'override')
              and p_overwrite_manual is not true then
          v_reason := 'hand_entered';
        else
          update public.pokemon_card_images
             set retail_price_cents = p_cents, retail_price_source = 'manual'
           where id = v_id;
          delete from public.sealed_retail_price_override o
           where o.tcgplayer_product_id = v_product_id and o.retail_price_cents is null;
        end if;
      elsif p_action = 'clear' and v_source is distinct from 'manual' and not v_null_override then
        v_reason := 'unchanged';
      elsif p_action = 'blank' and v_null_override and v_source = 'override' and v_cents is null then
        v_reason := 'unchanged';
      else
        -- The refresh never touches a manual row, so release it first.
        update public.pokemon_card_images
           set retail_price_cents = null, retail_price_source = null
         where id = v_id and retail_price_source = 'manual';
        if p_action = 'clear' then
          delete from public.sealed_retail_price_override o
           where o.tcgplayer_product_id = v_product_id and o.retail_price_cents is null;
        else
          insert into public.sealed_retail_price_override as o
                 (tcgplayer_product_id, retail_price_cents, reason)
          values (v_product_id, null, 'No MSRP (set on /admin)')
          on conflict (tcgplayer_product_id) do update
             set retail_price_cents = null, reason = excluded.reason, updated_at = now();
        end if;
      end if;
    end if;

    if v_reason is null then
      v_processed := v_processed + 1;
    else
      v_skipped := jsonb_set(v_skipped, array[v_reason], to_jsonb((v_skipped ->> v_reason)::int + 1));
      v_skipped_items := v_skipped_items || jsonb_build_object('id', v_id, 'reason', v_reason);
    end if;
  end loop;

  if p_action <> 'set' then
    perform public.refresh_sealed_retail_price_defaults();
  end if;

  return jsonb_build_object(
    'action', p_action,
    'requested', v_requested,
    'processed', v_processed,
    'skipped', v_skipped,
    'skipped_items', v_skipped_items
  );
end;
$$;

comment on function public.admin_sealed_msrp_bulk(uuid[], text, integer, boolean) is
  'Operator-only sealed MSRP edit (/admin Sealed MSRPs panel) over 1-200 pokemon_card_images ids: set (manual value; skips hand-entered values unless p_overwrite_manual), clear (back to the automatic value), blank (NULL-cents override = no MSRP). clear and blank run refresh_sealed_retail_price_defaults(). Returns requested (distinct ids) / processed / skipped {hand_entered, not_sealed, unchanged} / skipped_items. Deliberate invariant-#9 client surface (internal profiles.is_operator check). See 20261122000000.';

revoke execute on function public.admin_sealed_msrp_bulk(uuid[], text, integer, boolean) from public, anon;
grant execute on function public.admin_sealed_msrp_bulk(uuid[], text, integer, boolean) to authenticated, service_role;
