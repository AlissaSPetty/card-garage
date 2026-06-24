# MVP-02 — Stripe Billing & Subscription Tiers

| Field | Value |
|-------|-------|
| **Story ID** | MVP-02 |
| **Priority** | P0 — Revenue |
| **Estimate** | **M — 1–2 engineering weeks** |
| **Depends on** | MVP-01 (authenticated users) |
| **Blocks** | MVP-03, MVP-08, all paid features |
| **Displaces** | Terapeak ($28/mo bundle), 130point mobile subs ($10–40/mo) |

---

## User Story

**As a** professional seller who saves hours weekly on pricing research,  
**I want to** subscribe to Seller Pro ($12/mo) with a credit card and manage my subscription in a self-serve portal,  
**So that** I pay less than Terapeak while getting finish-aware comps plus TCGplayer context.

**As a** hobbyist collector browsing for free,  
**I want to** stay on a free tier without entering payment details,  
**So that** I can evaluate the Hot 24 and limited catalog before upgrading.

**As an** operator,  
**I want** Stripe webhooks to sync subscription state into Postgres reliably,  
**So that** feature gates (MVP-03) always reflect payment status without manual intervention.

---

## Competitive Context

| Competitor | Price | Our target |
|------------|-------|------------|
| eBay Terapeak | ~$28/mo (Store bundle) | Seller Pro **$12/mo** research-only |
| 130point mobile | $10–40/mo | Undercut mid-tier with **automation + catalog** |
| PriceCharting Pro | ~$6/mo | Collector Pro **$8/mo** (post-MVP bundle) |
| Collectr premium | ~$8/mo | Collector Pro parity |

**MVP minimum:** Free + **Seller Pro** ($12/mo). Collector Pro and Shop tiers can be **Stripe products created but not marketed** until POST-07/POST-13.

---

## Existing Repo Assets

| Asset | Reuse |
|-------|-------|
| Supabase Auth `auth.users` | Link to Stripe Customer |
| Edge Functions pattern | New `stripe-webhook`, `create-checkout-session` |
| Vault secrets pattern | Store `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |
| Business plan tiers | `BUSINESS_PLAN.md` §5 pricing table |

**Not built:** Any Stripe integration.

---

## Scope

### In scope

- Stripe Products & Prices: at minimum `seller_pro_monthly` ($12), `free` (no Stripe object — default)
- **Checkout Session** (Stripe Hosted Checkout) from in-app Upgrade CTA
- **Customer Portal** link for cancel / update payment method
- Webhook handler edge function: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`
- `public.billing_subscriptions` or extend `profiles` with: `stripe_customer_id`, `stripe_subscription_id`, `tier`, `status`, `current_period_end`
- Idempotent webhook processing (store Stripe event IDs)
- Grace period behavior on `past_due` (product decision — recommend: 3-day read-only Pro)

### Out of scope

- Usage-based billing (eBay API calls are global fixed cost)
- Annual plans (follow-up — easy Stripe add)
- Coupons/promo codes (follow-up)
- Tax (Stripe Tax — follow-up if US nexus)
- In-app invoice PDF display

---

## Acceptance Criteria

### AC-1: Upgrade to Seller Pro

- **Given** I am a Free tier user signed in  
- **When** I click Upgrade and complete Stripe Checkout  
- **Then** within 60s my `profiles.tier` (or equivalent) is `seller_pro` and MVP-03 gates unlock.

### AC-2: Webhook idempotency

- **Given** Stripe retries the same `checkout.session.completed` event  
- **When** webhook runs twice  
- **Then** subscription row is unchanged (no duplicate rows).

### AC-3: Cancellation

- **Given** I cancel via Customer Portal at period end  
- **When** `current_period_end` passes  
- **Then** tier reverts to `free` and gates tighten per MVP-03.

### AC-4: Payment failure

- **Given** renewal charge fails  
- **When** Stripe marks subscription `past_due`  
- **Then** user sees billing banner; tier policy applied (grace or immediate downgrade — document choice).

### AC-5: Security

- **Given** webhook endpoint is public  
- **When** request lacks valid Stripe signature  
- **Then** 400 response, no DB mutation.

---

## Business Rules

1. **Stripe is source of truth** for paid status; Postgres cache is for fast RLS/feature checks.
2. One Stripe Customer per `auth.users.id` — create on first checkout, reuse thereafter.
3. **Free tier is default** for all new sign-ups (MVP-01).
4. Do not expose Stripe secret keys to the browser; Checkout Session created server-side (Edge Function with service role).
5. Webhook handler uses **service role** Supabase client only.
6. PCI: never store card numbers; Stripe Hosted Checkout only for MVP.

---

## Technical Notes

### Suggested schema

```sql
create type public.subscription_tier as enum (
  'free', 'collector_pro', 'seller_pro', 'collector_seller', 'shop'
);

create type public.subscription_status as enum (
  'active', 'trialing', 'past_due', 'canceled', 'incomplete'
);

create table public.billing_subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  tier public.subscription_tier not null default 'free',
  status public.subscription_status not null default 'active',
  current_period_end timestamptz,
  updated_at timestamptz not null default now()
);

create table public.stripe_webhook_events (
  id text primary key, -- Stripe event id
  processed_at timestamptz not null default now()
);
```

RLS: users `select` own row only; writes via service role in webhook.

### Edge functions

| Function | Auth | Purpose |
|----------|------|---------|
| `stripe-create-checkout` | User JWT | Returns Checkout URL for `price_id` |
| `stripe-create-portal` | User JWT | Returns Portal URL |
| `stripe-webhook` | Stripe signature | Sync subscription state |

Register in `supabase/config.toml`; webhook `verify_jwt = false`.

### Frontend

- `listing-admin/src/BillingPage.tsx` or section in header: current tier, Upgrade, Manage subscription
- TanStack Query key `["billing-subscription", userId]`

---

## Questions & Follow-ups

1. **Free trial?** 7-day Seller Pro trial increases conversion but complicates gates — recommend 14-day trial via Stripe `trial_period_days`.
2. **Bundle SKU timing?** Create Stripe prices for Collector+Seller ($18) and Shop ($25) now or at POST-07/POST-13?
3. **Grandfather internal operators?** Seed `billing_subscriptions.tier = seller_pro` for team emails?
4. **Stripe mode:** Separate test/live Price IDs in env — document in `.env.example`.
5. **Abuse:** One account per email; consider blocking disposable email domains later.

---

## Definition of Done

- [ ] Stripe products/prices created in test mode ← **pending: operator to create in Stripe Dashboard**
- [ ] Checkout → webhook → DB tier update E2E tested with Stripe CLI ← **pending: requires Stripe setup above**
- [ ] Customer Portal cancel/renew tested ← **pending: requires Stripe setup above**
- [x] RLS policies on billing table verified — migrations applied, `billing_own` SELECT policy active
- [x] Deploy docs: webhook URL (`https://hfkjjzgueqljzosatjhd.supabase.co/functions/v1/stripe-webhook`), secrets documented in `supabase/edge-secrets.env.example`
- [ ] MVP-03 can read `tier` reliably ← unblocked; `billing_subscriptions.tier` is live

**Engineering implementation complete as of 2026-06-24.** Three edge functions deployed (`stripe-create-checkout`, `stripe-create-portal`, `stripe-webhook`), `BillingPage.tsx` + `/billing` route shipped, `billing_subscriptions` and `stripe_webhook_events` tables live. Blocked only on Stripe Dashboard setup (Products, Prices, Webhook registration) and the resulting E2E CLI test.

---

## Time Breakdown

| Task | Days |
|------|------|
| Schema + RLS | 1 |
| Checkout + Portal edge functions | 2 |
| Webhook handler + idempotency | 2–3 |
| Frontend billing UI | 1–2 |
| Stripe CLI E2E + error paths | 1–2 |
| **Total** | **7–10d (1–2w)** |
