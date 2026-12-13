# public-pages — POST-03 public SEO price pages

Thin Astro satellite that server-renders crawlable per-card pricing pages,
reusing `listing-admin/src/CardPricingPanel.tsx` (via the `@listing-admin`
Vite alias). Decided 2026-07-07 over a Vite-SSR retrofit of listing-admin,
which would have meant rebuilding the SPA's entry path for crawlability;
the satellite leaves listing-admin untouched.

## Routes

| Route | What |
|-------|------|
| `/card/{id}/{slug}` | Server-rendered card price page (TCGplayer per-finish + eBay sold comps). Non-canonical slugs 301 to the canonical. Schema.org Product/AggregateOffer JSON-LD. `Cache-Control: s-maxage=21600` for CDN caching. |
| `/sitemap.xml` | Hot movers (priority 0.9) + top 5,000 priced cards (0.6). Grow into a sitemap index before adding the long tail. |
| `/robots.txt` | Allow all + sitemap pointer. |
| `/` | Minimal landing page with app CTA. |
| `/how-we-calculate-prices` | Static explainer of the sold-price source chain (observed sales → third-party aggregate → asking-price estimate) and the TCGplayer plausibility check. Linked from the "How we calculate prices →" footer of `SoldTrustMeter`'s receipt popover in both apps (`SoldTrustMeter.tsx`'s `PRICE_METHODOLOGY_URL`). `Cache-Control: s-maxage=86400`. |

**Deliberately absent for anonymous visitors:** BIN/active-listing data, Hot 24,
search — matches Free-tier read rules (POST-03 spec). Don't add reads to
`src/lib/supabaseServer.ts` callers beyond card identity + TCG prices + sold comps.

## Setup

```sh
cd public-pages
npm install
cp .env.example .env   # fill in real values
npm run dev            # http://localhost:4321
npm run build && npm run preview
```

Env vars (see `.env.example`): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
(server-only — RLS grants on the catalog are authenticated-only, so anonymous
pages must read server-side; the key never reaches the browser),
`PUBLIC_SITE_URL`, `PUBLIC_APP_URL`.

## Architecture notes

- `output: "server"` with the `@astrojs/cloudflare` adapter (swapped from
  `@astrojs/vercel` 2026-12-13 for the move to Cloudflare Workers — see
  `docs/DEPLOYMENT.md`; adapter pinned `^12` for Astro 5). Settings are read at
  request time via `astro:env` (`getSecret()`), never `process.env`. Caching is
  done at the edge via each route's `Cache-Control` `s-maxage`, stored in the
  Workers Cache API by `src/middleware.ts`, rather than build-time
  prerendering (250k cards can't be prerendered). Local Workers run:
  `npm run build && npx wrangler dev` with a `.dev.vars` file (gitignored).
- React components render server-side only (no `client:` directives) — pages
  ship zero framework JS.
- `CardPricingPanel` must stay pure (no Supabase/session/Realtime imports) or
  this app's build breaks — that's by design; treat a breakage here as a signal
  the panel picked up an auth dependency it shouldn't have.
- `src/middleware.ts` has best-effort per-IP rate limiting (120 req/min) on
  `/card/`; real rate limiting belongs at the CDN in front of the origin.
