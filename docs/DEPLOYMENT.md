# Deployment

Production deploys on every push to `main`. Both sites run on **Cloudflare
Workers** (moved from Vercel 2026-12-13; the Vercel projects are deleted).
Four deployable surfaces, four mechanisms:

| Surface | Mechanism | Trigger |
|---------|-----------|---------|
| `listing-admin` (Vite SPA) | Worker `card-garage-app` → `app.cardgarage.io` (`listing-admin/wrangler.jsonc`) | Workers Builds — push to `main` |
| `public-pages` (Astro SSR) | Worker `card-garage-public` → `www.cardgarage.io` (`public-pages/wrangler.jsonc`) | Workers Builds — push to `main` |
| Supabase Edge Functions | `deploy-functions` job in `.github/workflows/ci.yml` | Push to `main`, after tests pass |
| Database migrations | **Manual** `supabase db push` | Operator-run, deliberately not automated |

Pushes to other branches upload preview versions on
`*.alissaspetty-1ee.workers.dev` (no production impact); the CI functions job
runs only on `main` pushes.

## How it's wired

Cloudflare is also DNS for the `cardgarage.io` zone. Plan: **Workers Paid**
($5/mo) — the free tier's 10 ms CPU limit per request is too tight for
server-rendered React.

- `app.cardgarage.io` and `www.cardgarage.io` are **custom domains** on their
  Workers (Worker → Settings → Domains & Routes). Cloudflare owns those DNS
  records and certificates — don't add `app`/`www` records by hand.
- The bare domain `cardgarage.io` is a dummy proxied record (`AAAA @ → 100::`)
  plus a **Redirect Rule** "apex to www": hostname equals `cardgarage.io` →
  `concat("https://www.cardgarage.io", http.request.uri.path)`, 301, preserve
  query string. Keep the record proxied or the rule never fires.

## Workers Builds settings (per Worker → Settings → Builds)

| Setting | `card-garage-app` | `card-garage-public` |
|---------|-------------------|----------------------|
| Root directory | `listing-admin` | `public-pages` |
| Build command | `npm ci && npm run build` | `npm run build` |
| Deploy command (production branch) | `npx wrangler@4 deploy` | `npx wrangler deploy` |
| Branch command (other branches) | `npx wrangler preview` (**Previews Base** tab → Preview command) | `npx wrangler versions upload` |
| Build variables (Builds → Variables) | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_PUBLIC_SITE_URL` (Vite bakes these in); set on both the Production and Previews Base tabs | none |
| Runtime secrets (Settings → **Variables and secrets**, top of the page) | none | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PUBLIC_SITE_URL`, `PUBLIC_APP_URL` — all type **Secret** |

Gotchas, hit during the 2026-12-13 setup unless dated otherwise:
- **The branch command must never be `deploy`** — it runs for every non-`main`
  branch, and `deploy` would push that branch to production.
- **`card-garage-app` uses Worker Previews, so `listing-admin/wrangler.jsonc`
  must keep its `"previews": {}` block** (2026-12-22). Its Builds settings have
  separate Production and Previews Base tabs, and branches run `wrangler
  preview`. Without the block, every PR build failed after a successful Vite
  build with "Your Wrangler configuration is missing a `previews` block", while
  `main` (`wrangler deploy`) kept passing. Cloudflare documents the switch to
  Worker Previews as one-way, so don't plan on going back to `versions upload`.
- **public-pages settings are runtime secrets, not build variables.** It reads
  them per request through `astro:env` (`getSecret()` in
  `src/lib/supabaseServer.ts`, schema in `astro.config.mjs`) — Workers has no
  `process.env`. Build variables never reach the running Worker; plain-text
  runtime variables are reset by every `wrangler deploy` (nothing is declared in
  `wrangler.jsonc`). Secrets are the only type that persists, so the two public
  URLs are secrets too. Missing values show up as `localhost:4321` in canonical
  links/robots.txt and as 500s on card pages and the sitemap.
- Values are trimmed in code, but type them by hand anyway — a pasted trailing
  tab broke every canonical link once.
- wrangler is a devDependency of `public-pages` only. `listing-admin` fetches
  it with `npx wrangler@4` because wrangler needs Node 22 and CI's
  `listing-admin` job runs Node 20.
- Use framework preset **None** and the Workers flow (create the Worker, then
  Settings → Builds → Connect). The Pages flow ("Build output directory") and
  the template flow ("A Git repository will be created for you") are both wrong
  for this repo. The Cloudflare GitHub app must have access to `card-garage`,
  or builds silently never run ("This project is disconnected from your Git
  account").

## Caching and rate limiting

- Worker responses bypass the zone's CDN cache, so
  `public-pages/src/middleware.ts` stores every 200 response carrying
  `s-maxage` in the Workers Cache API (`caches.default`) and serves repeats
  from it. Entries live per data center and survive deploys. On the custom
  domain a zone purge (by URL, or Purge Everything) clears them; on
  `*.workers.dev` they just expire on `s-maxage` (card pages 6 h,
  legal/methodology 24 h) — add a query string to bypass while testing.
- The middleware's per-IP limit on `/card/*` is in-memory per isolate —
  best-effort only. Real protection is a Cloudflare **Rate limiting rule** on
  `/card/*` (zone → Security → WAF), which sees real visitor IPs.

## Origin-dependent config elsewhere (the step people forget)

- Supabase Dashboard → Authentication → URL Configuration: Site URL
  `https://app.cardgarage.io`, redirect allow-list `https://app.cardgarage.io/**`
  (magic links, `/reset-password`, `/auth?next=…`) plus
  `https://*.alissaspetty-1ee.workers.dev/**` for preview versions.
- Edge secrets: `supabase secrets set LIVE_APP_URL=https://app.cardgarage.io`
  (Stripe checkout/portal redirects, invite links, links in alert emails —
  resolved by `_shared/app_url.ts`; `DEV_APP_URL` is the local-stack twin).
  The Edge secret `PUBLIC_APP_URL` was retired 2026-09-17 and deleted from prod
  2026-09-28 — don't recreate it. (public-pages' Worker secret `PUBLIC_APP_URL`
  is a different variable and still required.)
- Stripe webhook endpoint is unaffected (it targets the Supabase functions
  host, not these sites).

## Rolling back a bad deploy

Worker → Deployments → pick the previous version → **Rollback**. It takes
effect immediately and doesn't need a rebuild.

## Notes

- `VITE_PUBLIC_APP_URL` is optional and only read by the native iOS build (auth
  email redirects / share links — `docs/IOS.md`); the iOS app is built locally
  from `listing-admin/`, not deployed by Workers Builds.
- The pg_cron-only invariant (#3) is untouched: Workers Builds/CI deploy code,
  nothing here schedules ingest work.
