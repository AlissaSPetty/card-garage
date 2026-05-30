# MVP-08 — Free Tier Catalog Limits

| Field | Value |
|-------|-------|
| **Story ID** | MVP-08 |
| **Priority** | P0 — Monetization funnel |
| **Estimate** | **S — 3–5 engineering days** |
| **Depends on** | MVP-03 (tier gating framework) |
| **Blocks** | Launch pricing integrity |
| **Displaces** | 130point free unlimited search (we trade unlimited for automation) |

---

## User Story

**As a** Free tier user,  
**I want to** browse Hot 24 and sample the catalog enough to see finish-aware sold comps,  
**So that** I understand the product before paying, but I hit a natural limit if I try to use it as my daily pricing tool.

**As a** Seller Pro subscriber,  
**I want** unlimited catalog access without counters,  
**So that** my workflow at 10–500 listings/week is uninterrupted.

---

## Competitive Context

Business plan Free tier: "Top 100 cards by activity; 7-day history; no BIN comps." MVP-03 defines matrix; this story **implements** catalog/search limits specifically.

---

## Existing Repo Assets

| Asset | Reuse |
|-------|-------|
| Grid fetch | `pokemonDashboardGridFetch.ts` |
| Filters | `PokemonCardFilters` |
| Hot 24 IDs | Dashboard hot movers query |
| Tier hook | MVP-03 `useSubscriptionTier` |
| Usage table | MVP-03 `user_daily_usage` |

---

## Scope

### In scope

- Free tier grid: when not filtering, show **Hot 24 + top N by tcgplayer activity** (N=100 configurable)
- Free tier search: allow search but cap **unique card detail views** per UTC day (default 5)
- Free tier: block export (POST-13 until then, hide UI)
- Upgrade modal when limit hit with Stripe Checkout link
- Seller Pro: remove all caps in fetch paths

### Out of scope

- IP-based rate limiting
- Per-finish view counting (count by card_id only)

---

## Acceptance Criteria

### AC-1: Free grid scope

- **Given** Free user on dashboard with no filters  
- **When** grid loads page 1  
- **Then** results ⊆ Hot 24 ∪ top activity cards; total accessible ≤ 100 unique cards.

### AC-2: Pro full grid

- **Given** Seller Pro with filters on set X  
- **When** paginating  
- **Then** full catalog pagination works as today.

### AC-3: Detail view cap

- **Given** Free user viewed 5 distinct cards today  
- **When** opening 6th card detail  
- **Then** upgrade gate blocks content with CTA.

### AC-4: Hot 24 always free

- **Given** Free user  
- **When** opening card from Hot 24 strip  
- **Then** counts toward 5/day limit OR exempt — **product decision** (recommend: Hot 24 views exempt from cap to maximize demo).

---

## Business Rules

1. Limits enforced **server-side** (RPC increment + check), not client-only.
2. Hot 24 strip access **never paywalled** (synthesis invariant).
3. Count resets at UTC midnight (`user_daily_usage.usage_date`).
4. Downgraded users immediately subject to Free limits.
5. Operator accounts bypass limits (`is_operator`).

---

## Technical Notes

### RPC

```sql
create function public.check_and_record_card_view(p_card_id uuid)
returns boolean -- true if allowed
language plpgsql security definer ...
```

Called from `CardDetailPage` on mount when tier = free.

### Grid fetch modification

Option A: PostgREST filter `id in (...allowed ids...)` for free — may hit URL length limits; prefer RPC `dashboard_grid_free(page, filters)`.

Option B: Client-side filter on hot+top100 — **insecure**; use RPC.

Files: `pokemonDashboardGridFetch.ts`, new migration, `CardDetailPage.tsx`.

---

## Questions & Follow-ups

1. **Are Hot 24 detail views exempt from daily cap?** Recommend yes.
2. **Search results visible but detail locked?** Teaser pricing on grid only for Free — partial row blur?
3. **100 card pool refresh daily?** Tie to `dashboard_hot_movers` + activity view refresh at catalog generation.

---

## Definition of Done

- [ ] Free limits enforced via RPC
- [ ] Pro unaffected
- [ ] Upgrade path tested
- [ ] Limits documented in MVP-04 pricing table

---

## Time Breakdown

| Task | Hours |
|------|-------|
| RPC + migration | 8–10 |
| Grid fetch integration | 6–8 |
| Card detail gate + UX | 6–8 |
| QA edge cases | 4–6 |
| **Total** | **24–32h (~3–5d)** |
