-- Stripe correctness hardening (production-readiness remediation Phase 10,
-- 2026-07-14 — see TEMP.md). Two schema-level problems here; the third
-- (webhook idempotency dead code, 10a) and fourth (checkout price/URL
-- allowlisting, 10c) are pure code fixes in the same commit, no migration.
--
-- 10b — out-of-order events: Stripe does not guarantee webhook delivery
-- order (retries, redeliveries). An older customer.subscription.updated
-- arriving after a newer one could silently overwrite fresher state with
-- staler state — e.g. resurrect a canceled subscription back to active.
-- Every subscription-state write now goes through
-- apply_stripe_subscription_event() / mark_stripe_subscription_past_due(),
-- which apply the write only when the incoming event's `created` timestamp
-- is strictly newer than the row's last_stripe_event_created watermark (or
-- the watermark is still null) — an out-of-order event becomes a no-op.
--
-- 10d — trial farming: trial_period_days was granted unconditionally on
-- every checkout session (stripe-create-checkout/index.ts) — cancel, then
-- re-subscribe, for an infinite string of free trials. had_paid_subscription
-- is a monotonic flag (set true the first time a subscription id is ever
-- associated with the customer; never reset back to false, including on
-- cancellation) that stripe-create-checkout now reads before deciding
-- whether to grant a trial.

alter table public.billing_subscriptions
  add column last_stripe_event_created timestamptz,
  add column had_paid_subscription     boolean not null default false;

comment on column public.billing_subscriptions.last_stripe_event_created is
  'Stripe event.created (the event''s own timestamp, not receipt time) of the '
  'last event allowed to write this row — the out-of-order-event guard '
  'watermark used by apply_stripe_subscription_event() / '
  'mark_stripe_subscription_past_due().';
comment on column public.billing_subscriptions.had_paid_subscription is
  'Monotonic: true once a Stripe subscription id has ever been associated '
  'with this customer. Never reset to false, including on cancellation. Read '
  'by stripe-create-checkout to withhold a free trial from anyone who has '
  'already had one — closes the cancel-and-resubscribe trial-farming loop.';

-- ---------------------------------------------------------------------------
-- apply_stripe_subscription_event(...) — the single guarded write path for
-- checkout.session.completed, customer.subscription.updated, AND
-- customer.subscription.deleted (deleted calls this with p_tier='free',
-- p_status='canceled', p_subscription_id=null, p_current_period_end=null —
-- same write shape, so no separate function is needed for it).
--
-- p_tier = null means "this event's price ID didn't resolve to a recognized
-- tier — leave the existing tier alone" (preserves the 2026-07-14
-- tierForPriceId() null-safety fix from remediation Phase 4b). Every other
-- column is written exactly as passed, including explicit nulls (the
-- deleted-event caller passes null subscription_id/period_end on purpose,
-- to clear them).
--
-- A plain guarded UPDATE, not an upsert: this table's row is provisioned at
-- sign-up (handle_new_user) and stripe_customer_id is populated by
-- stripe-create-checkout's synchronous Stripe Customer creation BEFORE the
-- browser is ever redirected to Stripe — so by the time any webhook event
-- about that customer can arrive, a row already exists. An upsert branch
-- would need a user_id Stripe's payload doesn't carry here; a no-match
-- update is the correct (and safe: no-op) behavior if that invariant is
-- ever violated.
-- ---------------------------------------------------------------------------
create or replace function public.apply_stripe_subscription_event(
  p_customer_id         text,
  p_subscription_id     text,
  p_tier                public.subscription_tier,
  p_status              public.subscription_status,
  p_current_period_end  timestamptz,
  p_event_created       timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.billing_subscriptions
    set stripe_subscription_id    = p_subscription_id,
        tier                      = coalesce(p_tier, tier),
        status                    = p_status,
        current_period_end        = p_current_period_end,
        last_stripe_event_created = p_event_created,
        had_paid_subscription     = had_paid_subscription or (p_subscription_id is not null),
        updated_at                = now()
  where stripe_customer_id = p_customer_id
    and (last_stripe_event_created is null or last_stripe_event_created < p_event_created);
end;
$$;

revoke execute on function public.apply_stripe_subscription_event(
  text, text, public.subscription_tier, public.subscription_status, timestamptz, timestamptz
) from public, anon, authenticated;
grant execute on function public.apply_stripe_subscription_event(
  text, text, public.subscription_tier, public.subscription_status, timestamptz, timestamptz
) to service_role;

-- ---------------------------------------------------------------------------
-- mark_stripe_subscription_past_due(...) — invoice.payment_failed only
-- touches status (never tier/subscription_id/period_end), so it gets its own
-- narrow guarded update rather than forcing callers to re-fetch and
-- round-trip the fields apply_stripe_subscription_event would otherwise
-- overwrite.
-- ---------------------------------------------------------------------------
create or replace function public.mark_stripe_subscription_past_due(
  p_customer_id   text,
  p_event_created timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.billing_subscriptions
    set status                    = 'past_due',
        last_stripe_event_created = p_event_created,
        updated_at                = now()
  where stripe_customer_id = p_customer_id
    and (last_stripe_event_created is null or last_stripe_event_created < p_event_created);
end;
$$;

revoke execute on function public.mark_stripe_subscription_past_due(text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.mark_stripe_subscription_past_due(text, timestamptz)
  to service_role;
