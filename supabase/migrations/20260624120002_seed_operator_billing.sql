-- Seed seller_pro tier for internal operator accounts so they bypass the
-- paywall without a Stripe subscription. stripe_customer_id and
-- stripe_subscription_id are intentionally left null; the webhook handler
-- upserts by stripe_customer_id so this row is safe from accidental overwrite.
insert into public.billing_subscriptions (user_id, tier, status)
select id,
       'seller_pro'::public.subscription_tier,
       'active'::public.subscription_status
from auth.users
where email in ('alissa@petty.io')
on conflict (user_id) do update
  set tier   = 'seller_pro',
      status = 'active';
