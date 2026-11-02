# Deployment

Production deploys on every push to `main`. Decided 2026-07-15 — see the
audit-remediation session. Four deployable surfaces, four mechanisms:

| Surface | Mechanism | Trigger |
|---------|-----------|---------|
| `listing-admin` (Vite SPA) | Vercel project `card-garage-app`, Root Directory `listing-admin` | Vercel GitHub integration — push to `main` |
| `public-pages` (Astro SSR) | Vercel project `card-garage-public`, Root Directory `public-pages` | Vercel GitHub integration — push to `main` |
| Supabase Edge Functions | `deploy-functions` job in `.github/workflows/ci.yml` | Push to `main`, after tests pass |
| Database migrations | **Manual** `supabase db push` | Operator-run, deliberately not automated |

PRs get Vercel preview URLs automatically; the CI functions job runs only on
`main` pushes.

## One-time Vercel setup (dashboard clicks, no code)

1. Sign in to vercel.com with GitHub; import the `card-garage` repo **twice**
   (two projects from one monorepo):

   **`card-garage-app`** — Root Directory `listing-admin`, framework Vite.
   `listing-admin/vercel.json` provides the SPA rewrite (all paths →
   `index.html`; real files like `/legal/*.md` still win — Vercel checks the
   filesystem before rewrites). Environment variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_PUBLIC_SITE_URL` — the public-pages origin (e.g. `https://yourdomain.com`)
   - `VITE_PUBLIC_APP_URL` — optional; this app's own origin. Only the native iOS build
     reads it (auth email redirects / share links — `docs/IOS.md`); the iOS app is built
     locally from `listing-admin/`, not deployed by Vercel.

   **`card-garage-public`** — Root Directory `public-pages`, framework Astro
   (adapter `@astrojs/vercel` is already in the repo; pinned `^8` for Astro 5 —
   bump together with astro). Environment variables:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` — server-side only; never gets a `PUBLIC_` prefix
   - `PUBLIC_SITE_URL` — this project's own origin
   - `PUBLIC_APP_URL` — the listing-admin origin (e.g. `https://app.yourdomain.com`)

2. **Domains** (each project → Settings → Domains):
   - apex + `www` → `card-garage-public` (the SEO surface)
   - `app.` subdomain → `card-garage-app`
   Add the DNS records Vercel shows you at your registrar; TLS is automatic.

3. **Origin-dependent config elsewhere** (the step people forget):
   - Supabase Dashboard → Authentication → URL Configuration:
     Site URL `https://app.yourdomain.com`, and add
     `https://app.yourdomain.com/**` to the redirect allowlist (magic links,
     `/reset-password`, and `/auth?next=…` return-path links all need it).
   - Edge secrets: `supabase secrets set LIVE_APP_URL=https://app.yourdomain.com`
     (Stripe checkout/portal redirects, invite links, links in alert emails —
     resolved by `_shared/app_url.ts`; `DEV_APP_URL` is the local-stack twin).
     The Edge secret `PUBLIC_APP_URL` was retired 2026-09-17 and deleted from prod
     2026-09-28 — don't recreate it. (public-pages' Vercel `PUBLIC_APP_URL` above is
     a different variable and still required.)
   - Stripe webhook endpoint is unaffected (it targets the Supabase functions
     host, not these sites).

## Notes

- **Vercel Hobby tier prohibits commercial use** — fine for wiring things up,
  but move to Pro before charging real users.
- `public-pages/src/middleware.ts`'s in-memory rate limit is per serverless
  instance on Vercel — it was documented as best-effort even under the node
  adapter; real protection is the platform's.
- The pg_cron-only invariant (#3) is untouched: Vercel/CI deploy code, nothing
  here schedules ingest work.
