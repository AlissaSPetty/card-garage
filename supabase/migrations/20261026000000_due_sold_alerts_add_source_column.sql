-- 20261026000000_due_sold_alerts_add_source_column.sql
--
-- Re-apply the `source` column addition to due_sold_threshold_alerts() as a NEW
-- migration, because editing 20261021000000 in place did not reach prod.
--
-- Why this exists (drift fix): an early (9-column, no `source`) form of
-- 20261021000000 was already recorded in prod's migration history before the
-- file was later edited to add the `source` OUT column. `supabase db push`
-- SKIPS any migration version already in the remote history, so the edited
-- 10-column body never applied — prod's due_sold_threshold_alerts() stayed at 9
-- columns while the committed 20261021000000 file defines 10, which the schema
-- drift check flags. A migration that is already applied cannot be re-run by
-- changing its file; the only way to move prod is a NEW migration. This is that
-- migration. (20261022/23/24 were brand-new files, so they applied normally —
-- which is why only this function drifted, not the deal_finder view.)
--
-- The function body below is BYTE-IDENTICAL to 20261021000000 section 3, so a
-- fresh replay (21 creates 10-col → 26 recreates 10-col) and prod (21-as-9-col →
-- 26 makes 10-col) both converge on exactly the same definition.
--
-- DROP first: adding the `source` OUT column changes the RETURNS TABLE row type,
-- which `create or replace function` cannot do. Grant posture is preserved
-- (SECURITY INVOKER; the trailing grant re-adds service_role, matching
-- 20260710000000). Deliberately NOT revoked from public/anon/authenticated —
-- invariant #9 covers SECURITY DEFINER functions; this is INVOKER, so RLS
-- applies as the caller and a revoke here would be an unrelated posture change.
--
-- Downstream consumers are already deployed and null-safe: the alert-dispatcher
-- bare-casts the RPC rows to DueSoldAlert[], and alert_email.ts's
-- soldAverageClause() degrades an unexpected/undefined source to generic wording
-- — so the pre-apply window (prod returning 9 cols) was already harmless; this
-- just makes the source-named provenance wording actually fire.

drop function if exists public.due_sold_threshold_alerts();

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
    and msc.sample_size > 0
    -- Only real sold sources — an asking-price estimate must never trigger a
    -- "sold" alert. Mirrors REAL_SOLD_SOURCES in soldCompSource.ts (20261021000000).
    and public.is_real_sold_source(msc.source)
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
