-- ---------------------------------------------------------------------------
-- Graded price alerts (graded-cards plan Phase 3)
-- ---------------------------------------------------------------------------
-- New alert kinds graded_sold_above / graded_sold_below on alert_subscriptions:
-- "PSA 10 sold above $X". Card-level + grade-level — card_type is a
-- required-but-ignored 'Normal' placeholder exactly like hot_mover_enter rows
-- (the column is the market_rss_card_type enum; grade can never live there).
--
-- Evaluated by due_graded_sold_alerts() against graded_card_sold_summaries'
-- current display price (coalesce(smart, median, average) — same order as the
-- summary table's trigger and the frontend's gradedDisplayPriceCents(); keep
-- in sync), gated on price_changed_at — the graded analog of POST-04's
-- "snapshot landed since last fire" rule, maintained by the summaries table's
-- BEFORE UPDATE trigger (20260724000000). Dispatched by the existing
-- alert-dispatcher Edge Function on the existing */10 pg_cron schedule — no
-- new cron job.

-- ----- 1. Columns + kind/threshold constraints -------------------------------

alter table public.alert_subscriptions
  add column grading_company text,
  add column grade text;

alter table public.alert_subscriptions drop constraint alert_subscriptions_alert_kind_check;
alter table public.alert_subscriptions add constraint alert_subscriptions_alert_kind_check
  check (alert_kind in (
    'sold_above', 'sold_below', 'hot_mover_enter',
    'graded_sold_above', 'graded_sold_below'
  ));

-- Rewrite with explicit NULL/NOT NULL conjuncts on EVERY branch — the
-- 20260712000000 lesson: `threshold_cents > 0` evaluates to NULL (not FALSE)
-- when the column is NULL, and CHECK only rejects definite FALSE, so any
-- branch missing an explicit null-state conjunct silently passes bad rows.
alter table public.alert_subscriptions drop constraint alert_subscriptions_threshold_cents_check;
alter table public.alert_subscriptions add constraint alert_subscriptions_threshold_cents_check
  check (
    (alert_kind in ('sold_above', 'sold_below')
       and threshold_cents is not null and threshold_cents > 0
       and grading_company is null and grade is null)
    or (alert_kind = 'hot_mover_enter'
       and threshold_cents is null
       and grading_company is null and grade is null)
    or (alert_kind in ('graded_sold_above', 'graded_sold_below')
       and threshold_cents is not null and threshold_cents > 0
       and grading_company is not null and grade is not null)
  );

-- ----- 2. Uniqueness ----------------------------------------------------------
-- The table UNIQUE (user, card, card_type, kind, threshold) predates grade:
-- under it, PSA 10 and PSA 9 alerts at the same threshold would collide (both
-- card_type 'Normal', grade not in the key; the grade columns are NULL-able so
-- they can't just be appended — NULLs don't collide, which would break the
-- sold_above dedup instead). Replace it with two partial unique indexes;
-- alert_subscriptions_hot_mover_unique (20260711000000) already covers
-- hot_mover_enter and is untouched.

alter table public.alert_subscriptions
  drop constraint alert_subscriptions_user_id_pokemon_card_image_id_card_type_key;

create unique index uq_alert_subscriptions_sold
  on public.alert_subscriptions (user_id, pokemon_card_image_id, card_type, alert_kind, threshold_cents)
  where alert_kind in ('sold_above', 'sold_below');

create unique index uq_alert_subscriptions_graded
  on public.alert_subscriptions (user_id, pokemon_card_image_id, alert_kind, grading_company, grade, threshold_cents)
  where alert_kind in ('graded_sold_above', 'graded_sold_below');

comment on table public.alert_subscriptions is
  'POST-04 sold-threshold + POST-05 hot-mover-entry + graded (Phase 3) price alerts. Owner-only RLS; evaluated by due_sold_threshold_alerts() / due_hot_mover_alerts() / due_graded_sold_alerts(), delivered by the alert-dispatcher Edge Function (email stub). Uniqueness via partial indexes per kind family since 20260725000000.';

-- ----- 3. Evaluator -----------------------------------------------------------

create or replace function public.due_graded_sold_alerts()
returns table (
  alert_id uuid,
  user_id uuid,
  pokemon_card_image_id uuid,
  grading_company text,
  grade text,
  alert_kind text,
  threshold_cents int,
  card_name text,
  current_price_cents int,
  sale_count int
)
language sql
stable
as $$
  select
    a.id,
    a.user_id,
    a.pokemon_card_image_id,
    a.grading_company,
    a.grade,
    a.alert_kind,
    a.threshold_cents,
    c.name,
    v.current_price_cents,
    g.sale_count
  from public.alert_subscriptions a
  join public.graded_card_sold_summaries g
    on g.pokemon_card_image_id = a.pokemon_card_image_id
   and g.grading_company = a.grading_company
   and g.grade = a.grade
  join public.pokemon_card_images c
    on c.id = a.pokemon_card_image_id
  cross join lateral (
    select coalesce(g.smart_price_cents, g.median_price_cents, g.average_price_cents)
      as current_price_cents
  ) v
  where a.alert_kind in ('graded_sold_above', 'graded_sold_below')
    and v.current_price_cents is not null
    and (
      (a.alert_kind = 'graded_sold_above' and v.current_price_cents >= a.threshold_cents)
      or (a.alert_kind = 'graded_sold_below' and v.current_price_cents <= a.threshold_cents)
    )
    and (a.last_triggered_at is null or a.last_triggered_at < now() - interval '24 hours')
    -- Re-fire gate: the summary's display price must have actually moved since
    -- the alert last fired — a PPT re-check that lands the same price bumps
    -- updated_at but not price_changed_at, and must not re-fire.
    and g.price_changed_at > coalesce(a.last_triggered_at, a.created_at);
$$;

grant execute on function public.due_graded_sold_alerts() to service_role;
revoke execute on function public.due_graded_sold_alerts() from public;
revoke execute on function public.due_graded_sold_alerts() from anon;
revoke execute on function public.due_graded_sold_alerts() from authenticated;
