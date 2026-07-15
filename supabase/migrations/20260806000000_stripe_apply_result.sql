-- ---------------------------------------------------------------------------
-- Stripe write RPCs report their outcome (2026-07-15 audit finding #5).
-- ---------------------------------------------------------------------------
-- apply_stripe_subscription_event() / mark_stripe_subscription_past_due()
-- (migration 20260804000000) were `returns void` plain guarded UPDATEs — a
-- zero-row match was indistinguishable from a successful write. Two zero-row
-- cases exist and need opposite handling:
--
--   * 'stale'  — the row exists but last_stripe_event_created >= the event's
--                timestamp: the out-of-order guard correctly rejected a
--                redelivered/older event. Ack to Stripe, all good.
--   * 'no_row' — NO row carries this stripe_customer_id. The 20260804 header
--                argued this "can't happen" because stripe-create-checkout
--                sets stripe_customer_id before redirecting — but two
--                concurrent checkout calls could both create a Stripe
--                customer and the loser's upsert clobbered the winner's id:
--                a paid checkout.session.completed for the clobbered
--                customer then matched zero rows SILENTLY — payment taken,
--                tier never granted. The webhook now treats 'no_row' as a
--                failure (deletes its idempotency row + returns 500 so
--                Stripe retries), and stripe-create-checkout now claims the
--                customer-id slot with a conditional update instead of a
--                blind upsert (code fix, same commit).
--
-- Return type change requires DROP + CREATE (CREATE OR REPLACE cannot change
-- a return type). Bodies are unchanged apart from the outcome reporting.
-- ---------------------------------------------------------------------------

begin;

drop function if exists public.apply_stripe_subscription_event(
  text, text, public.subscription_tier, public.subscription_status, timestamptz, timestamptz
);

create function public.apply_stripe_subscription_event(
  p_customer_id         text,
  p_subscription_id     text,
  p_tier                public.subscription_tier,
  p_status              public.subscription_status,
  p_current_period_end  timestamptz,
  p_event_created       timestamptz
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows int;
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

  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    return 'applied';
  end if;
  if exists (
    select 1 from public.billing_subscriptions
     where stripe_customer_id = p_customer_id
  ) then
    return 'stale';
  end if;
  return 'no_row';
end;
$$;

comment on function public.apply_stripe_subscription_event(
  text, text, public.subscription_tier, public.subscription_status, timestamptz, timestamptz
) is
  'Guarded write path for all stripe-webhook subscription-state events. '
  'Returns ''applied'' (row updated), ''stale'' (out-of-order guard rejected '
  'an older event — ack it), or ''no_row'' (no row carries this customer id — '
  'the webhook must FAIL the delivery so Stripe retries). See migrations '
  '20260804000000 and 20260806000000.';

revoke execute on function public.apply_stripe_subscription_event(
  text, text, public.subscription_tier, public.subscription_status, timestamptz, timestamptz
) from public, anon, authenticated;
grant execute on function public.apply_stripe_subscription_event(
  text, text, public.subscription_tier, public.subscription_status, timestamptz, timestamptz
) to service_role;

drop function if exists public.mark_stripe_subscription_past_due(text, timestamptz);

create function public.mark_stripe_subscription_past_due(
  p_customer_id   text,
  p_event_created timestamptz
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows int;
begin
  update public.billing_subscriptions
    set status                    = 'past_due',
        last_stripe_event_created = p_event_created,
        updated_at                = now()
  where stripe_customer_id = p_customer_id
    and (last_stripe_event_created is null or last_stripe_event_created < p_event_created);

  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    return 'applied';
  end if;
  if exists (
    select 1 from public.billing_subscriptions
     where stripe_customer_id = p_customer_id
  ) then
    return 'stale';
  end if;
  return 'no_row';
end;
$$;

comment on function public.mark_stripe_subscription_past_due(text, timestamptz) is
  'invoice.payment_failed status-only write. Same ''applied''/''stale''/'
  '''no_row'' contract as apply_stripe_subscription_event() — see migration '
  '20260806000000.';

revoke execute on function public.mark_stripe_subscription_past_due(text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.mark_stripe_subscription_past_due(text, timestamptz)
  to service_role;

commit;
