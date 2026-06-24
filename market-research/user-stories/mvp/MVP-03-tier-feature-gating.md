# MVP-03 — Tier Feature Gating

| Field | Value |
|-------|-------|
| **Story ID** | MVP-03 |
| **Priority** | P0 |
| **Estimate** | **S — 3–5 engineering days** |
| **Depends on** | MVP-02 (`billing_subscriptions.tier`) |
| **Blocks** | MVP-08, POST-03, POST-13 |
| **Displaces** | Terapeak paywall, 130point premium limits |

---

## User Story

**As a** Free tier user,  
**I want to** clearly see what I can access today and what upgrades unlock,  
**So that** I understand why Seller Pro is worth $12/mo without feeling tricked by hidden limits.

**As a** Seller Pro subscriber,  
**I want** full catalog search, BIN comps on card detail, and extended history when shipped,  
**So that** my subscription delivers immediate tangible value over free tools.

**As a** developer agent,  
**I want** a single source of truth for tier → capability mapping enforced in both UI and RLS,  
**So that** users cannot bypass gates via direct PostgREST calls.

---

## Competitive Context

Free tier must be **generous enough for SEO/demo** (POST-03 funnel) but **limited enough** to convert sellers who price daily. PriceCharting free web is broad but stale; our free tier should emphasize **Hot 24 + sample card detail** as the hook.

---

## Existing Repo Assets

| Asset | Reuse |
|-------|-------|
| Dashboard grid | `PokemonDashboard.tsx`, `pokemonDashboardGridFetch.ts` |
| Card detail BIN fetch | `CardDetailPage.tsx` — `market-comps-card-fetch` on mount |
| Catalog view | `pokemon_card_images_with_market_activity` |
| Auth session | `App.tsx` |

---

## Proposed tier matrix (MVP)

| Capability | Free | Seller Pro |
|------------|:----:|:----------:|
| Hot 24 movers strip | ✅ Full | ✅ Full |
| Catalog search / grid | ⚠️ Top 100 by activity OR search capped 20 results/day | ✅ Full 250k+ |
| Card detail page | ⚠️ 5 unique cards/day | ✅ Unlimited |
| eBay sold comps (read) | ✅ On accessible cards | ✅ |
| eBay BIN comps | ❌ Hidden / locked | ✅ |
| TCGplayer finish rows | ✅ | ✅ |
| Price history charts | ❌ Current price only (no history) | ✅ 90d when shipped |
| CSV export | ❌ | ✅ Basic (POST-13 expands) |
| Realtime sold updates | ✅ | ✅ |
| Collection (unlimited items) | ✅ Current prices only | ✅ (until POST-07) |
| Collection price history + portfolio chart | ❌ | ❌ until POST-10 (Collector Pro) |

*Exact numbers are product tunables — encode in config table, not hardcoded scatter.*

---

## Scope

### In scope

- `public.tier_entitlements` config table OR TypeScript `tierConfig.ts` mirrored in SQL helper `user_tier()` 
- UI: lock icons, upgrade CTAs on gated sections (BIN block, search limit banner)
- Server enforcement: RLS policies or RPC wrappers that check tier for sensitive reads (BIN table, export)
- Hook: `useSubscriptionTier()` in React
- Edge functions: verify tier header/JWT claim for export endpoints (future)

### Out of scope

- Collector/Shop tier gates (add rows when POST-07/POST-13 ship)
- Per-user API rate limits on reads (Postgres can handle MVP scale)
- Feature flags service (LaunchDarkly) — overkill for MVP

---

## Acceptance Criteria

### AC-1: Free BIN lock

- **Given** I am Free tier on card detail  
- **When** page loads  
- **Then** BIN section shows blurred/locked state with Upgrade CTA; **no** call to `market-comps-card-fetch`.

### AC-2: Pro BIN access

- **Given** I am Seller Pro  
- **When** I open card detail  
- **Then** BIN comps load as today (existing behavior).

### AC-3: Search cap (Free)

- **Given** I am Free and exceeded daily unique card views  
- **When** I open another new card detail  
- **Then** I see upgrade prompt; sold data for allowed cards still works.

### AC-4: RLS bypass prevention

- **Given** I am Free  
- **When** I query BIN tables directly via anon client with my JWT  
- **Then** RLS returns no rows or policy error (if BIN gated at DB layer).

### AC-5: Tier refresh

- **Given** I complete Checkout  
- **When** I return to app without full reload  
- **Then** tier updates within 30s (poll billing query or Realtime on `billing_subscriptions` if enabled).

---

## Business Rules

1. **Never gate Hot 24** — primary viral/demo surface (synthesis P0).
2. **Never allow user-triggered sold refresh** regardless of tier (single-writer invariant).
3. Gating must **fail closed** on unknown tier → treat as `free`.
4. Downgrade at period end: user keeps read access to previously viewed cards? **Recommend no** — only gating counts forward.
5. Internal operators: `tier = seller_pro` via seed or `profiles.is_operator` bypass for support.

---

## Technical Notes

### SQL helper (example)

```sql
create or replace function public.current_user_tier()
returns public.subscription_tier
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select tier from billing_subscriptions where user_id = auth.uid()),
    'free'::public.subscription_tier
  );
$$;
```

### RLS example for BIN (if table `market_rss_active_observations`)

Policy: `using (current_user_tier() in ('seller_pro', 'collector_seller', 'shop'))` — adjust when tiers expand.

### Files

- New: `listing-admin/src/tierConfig.ts`, `listing-admin/src/useSubscriptionTier.ts`
- Modify: `CardDetailPage.tsx`, `PokemonDashboard.tsx`, `pokemonDashboardGridFetch.ts`
- Migration: entitlements + optional `user_daily_card_views` counter table

### Daily view counter

```sql
create table public.user_daily_usage (
  user_id uuid references auth.users(id),
  usage_date date not null default (current_date at time zone 'utc'),
  card_detail_views int not null default 0,
  primary key (user_id, usage_date)
);
```

Increment via RPC on card detail mount (Free only).

---

## Questions & Follow-ups

1. **Free catalog: top 100 static list vs search-any with view cap?** Recommend search-any with 5 card detail views/day — stronger upgrade pressure.
2. **Should Free see sample_size on sold comps?** Yes — transparency builds trust (MVP-06).
3. **Expose tier in JWT custom claims?** Optional optimization to avoid DB round-trip; webhook would update claim via Admin API — defer unless latency issue.
4. **Shop tier early access?** Manual Stripe + seed until POST-14.

---

## Definition of Done

- [ ] Tier matrix documented in `tierConfig.ts` and README
- [ ] UI gates on BIN + usage limits
- [ ] DB or RPC enforcement for at least BIN reads
- [ ] Upgrade CTA links to MVP-02 Checkout
- [ ] Tests: vitest for `tierConfig` pure functions

---

## Time Breakdown

| Task | Hours |
|------|-------|
| Schema + RPC + RLS | 8–12 |
| React hooks + UI locks | 8–12 |
| Usage counter + card detail integration | 4–6 |
| QA all tier paths | 4–6 |
| **Total** | **24–36h (~3–5d)** |
