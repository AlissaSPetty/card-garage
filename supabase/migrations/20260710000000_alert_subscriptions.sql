-- POST-04: Sold threshold price alerts.
--
-- alert_subscriptions holds per-user sold_above/sold_below alerts on a
-- card+finish. Owner-only RLS. Evaluation reads market_sold_comps (current
-- value) gated on a newer market_sold_comp_snapshots row existing since the
-- alert last fired, so a card whose sold average hasn't actually changed
-- since the last check never re-evaluates (business rule: evaluate sold
-- snapshot *value changes*, not every refresh attempt). Delivery is a stub
-- (alert-dispatcher Edge Function) until an email provider is wired up —
-- see CLAUDE.md.

create table public.alert_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  pokemon_card_image_id uuid not null references public.pokemon_card_images (id) on delete cascade,
  card_type public.market_rss_card_type not null,
  alert_kind text not null check (alert_kind in ('sold_above', 'sold_below')),
  threshold_cents int not null check (threshold_cents > 0),
  last_triggered_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, pokemon_card_image_id, card_type, alert_kind, threshold_cents)
);

create index idx_alert_subscriptions_user on public.alert_subscriptions (user_id);
create index idx_alert_subscriptions_card on public.alert_subscriptions (pokemon_card_image_id, card_type);

comment on table public.alert_subscriptions is
  'POST-04 sold-threshold price alerts. Owner-only RLS; evaluated by public.due_sold_threshold_alerts(), delivered by the alert-dispatcher Edge Function (email stub).';

alter table public.alert_subscriptions enable row level security;

create policy alert_subscriptions_select on public.alert_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));

create policy alert_subscriptions_insert on public.alert_subscriptions
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy alert_subscriptions_delete on public.alert_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Per-tier alert cap. STUB (MVP-03 tier gating not yet built): every tier,
-- including free, currently gets the Collector Pro cap so alerts are usable
-- ahead of real gating. Swap the `else 25` branch to `0` once MVP-03 ships,
-- matching the POST-04 spec's Free 0 / Collector Pro+ 25 / Shop 100 caps.
-- ---------------------------------------------------------------------------
create or replace function public.alert_subscription_cap_for_tier(p_tier text)
returns int
language sql
immutable
as $$
  select case p_tier
    when 'shop' then 100
    when 'seller_pro' then 25
    when 'collector_pro' then 25
    when 'collector_seller' then 25
    else 25 -- stub: free defaults to Collector Pro's cap until MVP-03 gating lands
  end;
$$;

create or replace function public.alert_subscriptions_enforce_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tier text;
  v_cap int;
  v_count int;
begin
  select tier into v_tier from public.billing_subscriptions where user_id = new.user_id;
  v_cap := public.alert_subscription_cap_for_tier(v_tier);
  select count(*) into v_count from public.alert_subscriptions where user_id = new.user_id;
  if v_count >= v_cap then
    raise exception 'Alert limit reached for your plan (cap: %)', v_cap;
  end if;
  return new;
end;
$$;

create trigger trg_alert_subscriptions_enforce_cap
  before insert on public.alert_subscriptions
  for each row execute function public.alert_subscriptions_enforce_cap();

-- ---------------------------------------------------------------------------
-- Evaluator: alerts whose current market_sold_comps value satisfies the
-- threshold, debounced 24h, and only when a snapshot has landed since the
-- alert's last trigger (or creation) — i.e. the sold value actually changed.
-- Not granted to `authenticated`; the alert-dispatcher Edge Function calls it
-- via the service-role connection (bypasses RLS).
-- ---------------------------------------------------------------------------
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
  sample_size int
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
    msc.sample_size
  from public.alert_subscriptions a
  join public.market_sold_comps msc
    on msc.pokemon_card_image_id = a.pokemon_card_image_id
   and msc.card_type = a.card_type
  join public.pokemon_card_images c
    on c.id = a.pokemon_card_image_id
  where msc.average_price_cents is not null
    and msc.sample_size > 0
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

create or replace function public.mark_alerts_triggered(p_alert_ids uuid[])
returns void
language sql
as $$
  update public.alert_subscriptions
  set last_triggered_at = now()
  where id = any(p_alert_ids);
$$;

grant execute on function public.mark_alerts_triggered(uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- pg_cron: dispatcher every 10 min, matching the sold-comps-queue-worker
-- cadence — comfortably inside POST-04's 15-min acceptance criterion.
-- ---------------------------------------------------------------------------
select cron.schedule(
  'alert-dispatcher',
  '*/10 * * * *',
  $$ select private.cron_post('/alert-dispatcher', '{}'::jsonb, 'alert-dispatcher') $$
);
