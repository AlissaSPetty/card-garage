# MVP-04 — Seller Pro Landing & Onboarding

| Field | Value |
|-------|-------|
| **Story ID** | MVP-04 |
| **Priority** | P0 — Conversion |
| **Estimate** | **M — 1 engineering week** |
| **Depends on** | MVP-01, MVP-02 (CTA to checkout) |
| **Blocks** | GTM launch |
| **Displaces** | 130point landing (none — ad hoc search), Terapeak eBay-native UX |

---

## User Story

**As a** seller arriving from Reddit/YouTube referral,  
**I want to** immediately understand that this tool shows **per-finish eBay sold + TCGplayer** in one place with **Hot 24 movers**,  
**So that** I sign up within 2 minutes because the value prop is obvious vs Terapeak/130point.

**As a** newly signed-up user,  
**I want** a guided first session that lands me on Hot 24 and opens one example card detail,  
**So that** I experience the "aha moment" without reading documentation.

---

## Competitive Context

**Messaging cheat sheet (from synthesis):**

| Audience | Lead | Proof |
|----------|------|-------|
| eBay seller | "Terapeak is a search box. We're a Pokémon dashboard." | Finish rows + Hot 24 |
| 130point user | "Stop crafting searches. Open the card." | Catalog + auto refresh |

Landing must show **side-by-side finish spread** (MVP-05) above the fold or in hero animation.

---

## Existing Repo Assets

| Asset | Reuse |
|-------|-------|
| Dashboard Hot 24 | `PokemonDashboard.tsx` — post-login destination |
| Card detail | `CardDetailPage.tsx` |
| Theme toggle | Existing light/dark |
| Auth | MVP-01 flows |

---

## Scope

### In scope

- **Logged-out landing** at `/` or `/welcome`: hero, 3 value props, pricing table (Free vs Seller Pro), social proof placeholder, CTA Sign up / Sign in
- **Post-auth onboarding checklist** (dismissible): (1) View Hot 24, (2) Open a card with RH premium, (3) Upgrade optional
- Default route: authenticated users → dashboard (unchanged)
- Mobile-responsive layout (sellers browse on phone)
- Analytics hooks (optional): PostHog `signup_started`, `onboarding_step_completed` — stub events if PostHog not wired

### Out of scope

- Full marketing CMS
- Blog / content hub (Phase 3 GTM)
- Public SEO card pages (POST-03)
- Video embed production (link placeholder OK)

---

## Acceptance Criteria

### AC-1: Logged-out hero

- **Given** I visit `/` logged out  
- **When** page loads  
- **Then** I see headline, finish comparison visual, pricing, and Sign up CTA within first viewport on desktop.

### AC-2: Auth routing

- **Given** I click Sign up  
- **When** I complete MVP-01 flow  
- **Then** I redirect to dashboard with onboarding tooltip/step 1 active.

### AC-3: Onboarding completion

- **Given** onboarding is active  
- **When** I view Hot 24 and open any card detail  
- **Then** checklist marks steps complete; state persisted in `profiles.onboarding_completed_at` or localStorage.

### AC-4: Skip path

- **Given** I am a power user  
- **When** I dismiss onboarding  
- **Then** it does not reappear unless reset in settings.

---

## Business Rules

1. Landing must **not** expose operator tools (catalog ingest button hidden from non-operators — already partially true).
2. Pricing on landing must **match** Stripe Price amounts in MVP-02.
3. Do not promise features not shipped (collection, scanner) — label "Coming soon" if mentioned.
4. SEO: landing page `title`/`meta` optimized for "Pokémon TCG sold comps" / "eBay finish pricing" — not individual cards yet.

---

## Technical Notes

### Routing change

```tsx
// App.tsx routes
<Route path="/welcome" element={<LandingPage />} />
<Route path="/" element={session ? <PokemonDashboard /> : <Navigate to="/welcome" />} />
```

Or show landing at `/` when logged out (current auth gate replacement).

### New files

- `listing-admin/src/LandingPage.tsx`
- `listing-admin/src/OnboardingChecklist.tsx`
- `listing-admin/src/components/PricingTable.tsx`

### Profile column

```sql
alter table public.profiles add column onboarding_completed_at timestamptz;
```

---

## Questions & Follow-ups

1. **Separate marketing domain?** e.g. `app.` vs `www.` — defer; single Vite app OK for MVP.
2. **Demo mode without sign-up?** Read-only Hot 24 for logged-out users increases funnel but leaks value — product call.
3. **Which example card for hero?** Pick stable RH spread from competitor docs (130point.md conversion demo).
4. **Waitlist vs open sign-up?** MVP-01 decision.

---

## Definition of Done

- [ ] Landing responsive on mobile
- [ ] CTAs wired to auth + Stripe checkout
- [ ] Onboarding tracks 2 steps minimum
- [ ] Operator ingest UI not visible to normal users
- [ ] Lighthouse performance ≥80 on landing (no heavy assets)

---

## Time Breakdown

| Task | Days |
|------|------|
| Landing layout + copy structure | 2 |
| Pricing table + auth CTAs | 1 |
| Onboarding checklist + persistence | 1 |
| Routing + polish | 1 |
| **Total** | **~5d (1w)** |
