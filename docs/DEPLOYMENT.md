# Deployment

> **Hosting is moving from Vercel to Cloudflare Workers (code landed
> 2026-12-13, branch `cloudflare-workers-hosting`).** Both sites build for
> Workers now (`public-pages` uses `@astrojs/cloudflare`; `listing-admin` is
> served as static assets). **Until the DNS cutover below is done, production
> is still served by Vercel** — the Vercel section further down describes
> what's live, and stays as the rollback path for a week after cutover.

## Cloudflare Workers (target hosting)

Cloudflare already fronts both domains (DNS + proxy on the `cardgarage.io`
zone), so moving the origin there removes the second CDN, gives the origin
real visitor IPs, and allows commercial use without Vercel Pro. Plan:
**Workers Paid** ($5/mo) — the free tier's 10 ms CPU limit per request is too
tight for server-rendered React.

| Surface | Worker | Config |
|---------|--------|--------|
| `listing-admin` (Vite SPA) | `card-garage-app` → `app.cardgarage.io` | `listing-admin/wrangler.jsonc` — static assets, `not_found_handling: single-page-application` replaces `vercel.json`'s rewrite |
| `public-pages` (Astro SSR) | `card-garage-public` → `www.cardgarage.io` | `public-pages/wrangler.jsonc` — `dist/_worker.js`, `nodejs_compat` |

**Workers Builds setup** (Workers & Pages → Create → Import a repository, once
per Worker):

| Setting | `card-garage-app` | `card-garage-public` |
|---------|-------------------|----------------------|
| Root directory | `listing-admin` | `public-pages` |
| Build command | `npm ci && npm run build` | `npm ci && npm run build` |
| Deploy command | `npx wrangler@4 deploy` (wrangler isn't a devDependency here — it needs Node 22, CI runs Node 20) | `npx wrangler deploy` |
| Build variables | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_PUBLIC_SITE_URL` (Vite bakes these in) | none |
| Runtime variables | none | `PUBLIC_SITE_URL`, `PUBLIC_APP_URL` (text) |
| Runtime secrets | none | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |

public-pages reads all four at request time through `astro:env`
(`getSecret()` in `src/lib/supabaseServer.ts`, schema in `astro.config.mjs`) —
Workers has no `process.env`. Values are trimmed, so a pasted trailing
tab/space can't corrupt URLs again (it broke every canonical link on
2026-12-13). Enable non-production branch builds for preview URLs on
`*.workers.dev`, and add `https://*.<subdomain>.workers.dev/**` to the Supabase
Auth redirect allow-list so magic links work there.

**Caching.** Worker responses bypass the zone's CDN cache, so
`public-pages/src/middleware.ts` caches every 200 response that carries
`s-maxage` in the Workers Cache API (`caches.default`) and serves repeat
requests from it. Entries live per data center and are **not** cleared by a
deploy. On the custom domains a zone purge (by URL, or Purge Everything)
clears them; on `*.workers.dev` there's no zone, so they simply expire on
`s-maxage` (card pages 6 h, legal/methodology 24 h) — add a query string to
bypass while testing.

**Before merging the branch:** in Vercel → `card-garage-public` → Settings →
Git → Ignored Build Step, set the command to `exit 0`. After the merge, Vercel
would otherwise build `public-pages` with the Cloudflare adapter and replace
the live `www` site with output it can't serve. With builds skipped, Vercel
keeps serving its last good deployment until cutover. `card-garage-app` needs
nothing: its build is unchanged and `vercel.json` stays until Vercel is retired.
Test on the Workers' `*.workers.dev` URLs (Workers Builds can build the branch
before it's merged), then merge and cut over the same evening.

**Cutover** (app first, then www; do it at a quiet time):
1. Cloudflare DNS: delete the `app` record pointing at Vercel.
2. Worker `card-garage-app` → Settings → Domains & Routes → Add custom domain
   `app.cardgarage.io` (Cloudflare creates the record and certificate).
3. Verify, then repeat for `www.cardgarage.io` → `card-garage-public`.
4. Apex: Rules → Redirect Rules — hostname equals `cardgarage.io` →
   `https://www.cardgarage.io${path}`, 301, preserve query string (replaces
   Vercel's 308), then remove the apex's Vercel record.
5. Caching → Purge Everything.

**Rollback:** remove the Worker's custom domain and recreate the Vercel
record; proxied records switch within seconds. Leave the Vercel projects
untouched for a week, then disconnect their Git integration (so pushes stop
double-deploying) and delete them. Move the `/card/*` rate limit to a
Cloudflare Rate limiting rule at the same time (the middleware's in-memory
limit is per isolate and best-effort).

## Vercel (live until cutover)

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
