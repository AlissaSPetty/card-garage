-- Fix alert_subscriptions_threshold_cents_check: dropping threshold_cents'
-- NOT NULL in 20260711000000 exposed a NULL-handling gap in the CHECK
-- constraint. Postgres CHECK constraints only reject on a definite FALSE,
-- and `threshold_cents > 0` evaluates to NULL (not FALSE) when
-- threshold_cents is NULL, so `false OR NULL = NULL` passed the check —
-- silently allowing sold_above/sold_below rows with a NULL threshold
-- (due_sold_threshold_alerts() would then compare against NULL forever and
-- the alert would just never fire, with no error surfaced anywhere).
-- Adding an explicit `threshold_cents is not null` collapses that branch to
-- a definite FALSE instead of NULL.
alter table public.alert_subscriptions drop constraint alert_subscriptions_threshold_cents_check;
alter table public.alert_subscriptions add constraint alert_subscriptions_threshold_cents_check
  check (
    (alert_kind = 'hot_mover_enter' and threshold_cents is null)
    or (alert_kind in ('sold_above', 'sold_below') and threshold_cents is not null and threshold_cents > 0)
  );
