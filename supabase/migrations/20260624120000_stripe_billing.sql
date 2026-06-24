create type public.subscription_tier as enum (
  'free', 'collector_pro', 'seller_pro', 'collector_seller', 'shop'
);

create type public.subscription_status as enum (
  'active', 'trialing', 'past_due', 'canceled', 'incomplete'
);

-- Fast cache of Stripe subscription state. Stripe is the source of truth;
-- this table is written only by the stripe-webhook edge function (service role).
create table public.billing_subscriptions (
  user_id                uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id     text unique,
  stripe_subscription_id text unique,
  tier                   public.subscription_tier   not null default 'free',
  status                 public.subscription_status not null default 'active',
  current_period_end     timestamptz,
  updated_at             timestamptz                not null default now()
);

-- Idempotency log: Stripe event IDs are globally unique. The webhook handler
-- inserts here before processing; a conflict means the event is a duplicate.
create table public.stripe_webhook_events (
  id           text        primary key,  -- evt_... Stripe event ID
  processed_at timestamptz not null default now()
);

alter table public.billing_subscriptions  enable row level security;
alter table public.stripe_webhook_events  enable row level security;

-- Users may read their own billing row; all writes go through service role.
grant select on public.billing_subscriptions to authenticated;

create policy billing_own on public.billing_subscriptions
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- stripe_webhook_events is service-role-only; no authenticated grants.
