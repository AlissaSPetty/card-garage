# MVP-01 — Public Auth & Sign-Up

| Field | Value |
|-------|-------|
| **Story ID** | MVP-01 |
| **Status** | ✅ **Shipped** — June 2026 |
| **Priority** | P0 — Blocker for SaaS |
| **Estimate** | **S — 2–3 engineering days** |
| **Depends on** | 00-FOUNDATION (Supabase Auth already configured) |
| **Blocks** | MVP-02, MVP-03, all tenant-scoped features |
| **Displaces** | Terapeak G6 (standalone SaaS, no eBay seller account) |

---

## User Story

**As a** semi-pro Pokémon eBay seller who currently pays for Terapeak or bounces between 130point tabs,  
**I want to** create my own account with email and password without asking an operator for credentials,  
**So that** I can start using finish-aware sold comps on my own schedule and eventually subscribe without friction.

**As a** returning user,  
**I want to** sign in, reset my password, and stay signed in across browser sessions,  
**So that** the dashboard feels like a product I own, not an internal tool.

---

## Competitive Context

- **130point:** No account required (free web) — we trade zero-friction browse for **retention + billing** later.
- **Terapeak:** Requires eBay seller account — our signup is a **differentiation** ("research-only, no Store subscription").
- **PriceCharting / Collectr:** Standard email auth — table stakes.

**MVP scope:** Email/password only. OAuth (Google/Apple) is follow-up, not MVP blocker.

---

## Existing Repo Assets

| Asset | Path | Reuse |
|-------|------|-------|
| Supabase client | `listing-admin/src/supabaseClient.ts` | Extend, do not replace |
| Auth UI shell | `listing-admin/src/App.tsx` L90–120 | Sign-in form exists; add sign-up + forgot password |
| Supabase Auth | Project config | Email provider enabled |
| Session handling | `App.tsx` `getSession`, `onAuthStateChange` | Keep pattern |

---

## Scope

### In scope

- Public **Sign up** flow (email, password, confirm password)
- Email verification (Supabase default) — configurable strict vs optional for MVP
- **Forgot password** / magic link reset
- Sign-in (existing) retained
- Sign-out (existing) retained
- Route protection: unauthenticated users see marketing/auth shell; authenticated see dashboard
- Basic auth error messaging (duplicate email, weak password per Supabase settings)
- Optional: `display_name` in `auth.users` raw metadata for greeting

- Terms of Service and Privacy Policy checkbox on sign-up form; stores `profiles.agreed_to_terms_at` timestamp on acceptance

### Out of scope

- Google/Apple OAuth (follow-up)
- Organization / team invites (POST-15)
- MFA (defer)
- Custom SMTP branding (use Supabase default for MVP)
- Public SEO routes without auth (POST-03)

---

## Acceptance Criteria

### AC-1: Sign-up

- **Given** I am logged out on the auth page  
- **When** I submit a valid email + password (≥8 chars per project policy) on Sign up  
- **Then** Supabase creates a user, and I see either (a) "Check your email" if confirmation required, or (b) I am signed in and redirected to the dashboard.

### AC-1a: ToS checkbox required

- **Given** I am on the sign-up form  
- **When** I attempt to submit without checking the ToS/Privacy Policy checkbox  
- **Then** the form does not submit and displays a validation error prompting me to accept the terms.

### AC-1b: ToS acceptance recorded

- **Given** I complete sign-up with the checkbox checked  
- **When** my account is created  
- **Then** `profiles.agreed_to_terms_at` is set to the UTC timestamp of sign-up.

### AC-2: Sign-in

- **Given** a verified account exists  
- **When** I sign in with correct credentials  
- **Then** I land on `PokemonDashboard` with session persisted on refresh.

### AC-3: Password reset

- **Given** I forgot my password  
- **When** I request reset and complete the email link flow  
- **Then** I can sign in with the new password.

### AC-4: Protected routes

- **Given** I am not authenticated  
- **When** I navigate to `/card/:cardId`  
- **Then** I am redirected to auth (or see auth with return URL after login).

### AC-5: No operator gate

- **Given** MVP is deployed  
- **When** a new user completes sign-up  
- **Then** no manual allowlist or shared credential is required.

---

## Business Rules

1. **Do not remove** existing RLS that allows `authenticated` read on global catalog/sold tables.
2. New users default to **Free tier** until Stripe subscription exists (MVP-02); store tier in `profiles` or Stripe metadata — decision in MVP-02.
3. Password policy must match Supabase project settings; document min length in UI.
4. Sign-up rate limiting: rely on Supabase built-in; optional Cloudflare later.
5. **No eBay OAuth required** for research dashboard access (existing `SHOW_EBAY_CONNECTION` stays hidden/off for Seller Pro MVP unless product decides otherwise).

---

## Technical Notes

### Suggested migration

```sql
-- supabase/migrations/YYYYMMDDHHMMSS_user_profiles.sql
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  agreed_to_terms_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users read own profile"
  on public.profiles for select using (auth.uid() = id);

create policy "Users update own profile"
  on public.profiles for update using (auth.uid() = id);
```

Trigger `on auth.users insert` → insert `profiles` row (service role or security definer function).

### Files to touch

- `listing-admin/src/App.tsx` — auth modes: sign-in | sign-up | forgot
- New: `listing-admin/src/AuthPage.tsx` (optional extract)
- `supabase/config.toml` — confirm `enable_signup = true` for email

### Env

- Existing `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- Site URL / redirect URLs in Supabase dashboard for password reset

---

## Questions & Follow-ups

1. **Email confirmation required before dashboard access?** Strict reduces spam; loose improves conversion. Recommend: required for production, optional for staging.
2. **Single app vs split marketing site?** MVP can keep auth in `listing-admin`; marketing landing (MVP-04) may later be separate origin.
3. **Username vs email-only?** Default email-only display ("Signed in as {email}") matches current UI.
4. **Waitlist mode?** If launch is invite-only briefly, add `profiles.invited_at` — product decision.
5. **Terms of service checkbox on sign-up?** Resolved — checkbox is in scope (see AC-1a/1b). Legal documents are drafted at `docs/legal/TERMS_OF_SERVICE.md` and `docs/legal/PRIVACY_POLICY.md`; attorney review required before public launch.

---

## Definition of Done

- [x] Migration applied; profile row auto-created on sign-up (`20260624041814_user_profiles.sql`)
- [x] `profiles.agreed_to_terms_at` populated on sign-up (set by `handle_new_user` trigger)
- [x] Sign-up blocked when ToS checkbox unchecked
- [x] Sign-up, sign-in, sign-out manually tested end-to-end (requires Supabase redirect URL config)
- [x] Protected routes verified for `/` and `/card/:id`
- [x] No regression to existing dashboard for pre-existing users
- [x] Supabase Auth redirect URLs configured (Authentication → URL Configuration in dashboard)
- [x] ToS and Privacy Policy served at `/legal/TERMS_OF_SERVICE.md` and `/legal/PRIVACY_POLICY.md`; linked from checkbox

---

## Time Breakdown

| Task | Hours |
|------|-------|
| Migration + trigger + RLS | 4–6 |
| Auth UI (sign-up, forgot) | 6–8 |
| Route guard + redirect | 2–3 |
| QA + Supabase dashboard config | 2–4 |
| **Total** | **16–21h (~2–3d)** |
