-- ---------------------------------------------------------------------------
-- MVP-03 tier feature gating (2026-07-15, audit finding #6).
-- ---------------------------------------------------------------------------
-- Scope decided with the operator: NO daily card-detail view cap — the card
-- detail page stays reachable for every tier; premium data is locked in
-- place on the page instead. Server-enforced here:
--
--   1. current_user_tier() — fail-closed tier lookup ('free' when no billing
--      row / not signed in). SECURITY DEFINER so RLS policies on other
--      tables can consult billing_subscriptions without granting broader
--      read access.
--   2. BIN comps (eBay active listings) become paid-only reads:
--      market_rss_cards + market_rss_active_observations SELECT policies now
--      require a paid tier or operator (MVP-03 AC-1/AC-2/AC-4). Free-tier
--      PostgREST/Realtime reads return zero rows. service_role (edge
--      functions, public-pages) and postgres (pg_cron/DEFINER helpers,
--      which bypass RLS as table owner) are unaffected.
--   3. DROPPED: market_rss_cards_write_authenticated — a FOR ALL policy from
--      20260328120000 ("read/write for admin UI", pre-public-sign-up) that
--      let ANY authenticated user insert/update/delete BIN comp rows via
--      PostgREST. Found during the 2026-07-15 audit while scoping this
--      migration. All legitimate writers use the service role; no app code
--      writes this table as a user. (Its sibling market_set_names_write died
--      with its table in 20260329180000.)
--   4. Alert cap: free tier drops from the stub 25 to the POST-04 spec's 0,
--      with a clearer error message, plus an operator bypass (MVP-03
--      business rule 5). Existing free-tier alerts are grandfathered (the
--      cap is a BEFORE INSERT trigger — it blocks new creations only; the
--      dispatcher keeps honoring rows that already exist).
--
-- UI gating (locked BIN panel + upgrade CTAs, history-chart gate, alert-form
-- gates) and the market-comps-card-fetch free-caller 403 are code changes in
-- the same commit — the policies here are the enforcement the UI mirrors.
-- ---------------------------------------------------------------------------

begin;

-- 1) current_user_tier() ------------------------------------------------------

create or replace function public.current_user_tier()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select bs.tier::text
       from public.billing_subscriptions bs
      where bs.user_id = (select auth.uid())),
    'free'
  );
$$;

comment on function public.current_user_tier() is
  'Signed-in user''s billing tier, ''free'' when there is no row or no '
  'session (fail-closed, MVP-03 business rule 3). SECURITY DEFINER so RLS '
  'policies can consult billing_subscriptions. See migration 20260807000000.';

revoke execute on function public.current_user_tier() from public, anon;
grant execute on function public.current_user_tier() to authenticated, service_role;

-- 2) BIN reads: paid tier or operator ----------------------------------------

drop policy if exists market_rss_cards_select on public.market_rss_cards;
create policy market_rss_cards_select on public.market_rss_cards
  for select to authenticated
  using (
    (select public.current_user_tier()) <> 'free'
    or (select public.is_operator())
  );

drop policy if exists market_rss_active_observations_select on public.market_rss_active_observations;
create policy market_rss_active_observations_select on public.market_rss_active_observations
  for select to authenticated
  using (
    (select public.current_user_tier()) <> 'free'
    or (select public.is_operator())
  );

-- 3) Kill the legacy authenticated write path ---------------------------------

drop policy if exists market_rss_cards_write_authenticated on public.market_rss_cards;

-- 4) Alert cap: Free 0 / Collector Pro+ 25 / Shop 100 (POST-04 spec) ----------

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
    else 0 -- MVP-03 shipped: Free creates no alerts (was the stub 25)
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
  -- Operator bypass (MVP-03 business rule 5). Direct profile-row check, NOT
  -- is_operator(): inside a SECURITY DEFINER trigger current_user is the
  -- function owner, so is_operator()'s role fallback would wave everyone
  -- through — the 20260721000000 review_sold_comp lesson.
  if exists (
    select 1 from public.profiles p
     where p.id = new.user_id and p.is_operator
  ) then
    return new;
  end if;

  select tier into v_tier from public.billing_subscriptions where user_id = new.user_id;
  v_cap := public.alert_subscription_cap_for_tier(v_tier);
  if v_cap = 0 then
    raise exception 'Price alerts require a paid plan — upgrade to create alerts.';
  end if;
  select count(*) into v_count from public.alert_subscriptions where user_id = new.user_id;
  if v_count >= v_cap then
    raise exception 'Alert limit reached for your plan (cap: %)', v_cap;
  end if;
  return new;
end;
$$;

commit;
