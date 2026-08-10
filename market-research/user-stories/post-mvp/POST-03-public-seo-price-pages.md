# POST-03 — Public SEO Price Pages

| Field | Value |
|-------|-------|
| **Story ID** | POST-03 |
| **Priority** | Post-MVP #3 (P1 in synthesis) |
| **Estimate** | **L — 3–4 engineering weeks** |
| **Difficulty** | 3.5 / 10 (data easy; SSR infra moderate) |
| **Depends on** | MVP-06 (freshness UI patterns), MVP-04 (funnel CTAs) |
| **Displaces** | **PriceCharting** long-tail "[card] price" SEO |

---

## User Story

**As a** collector googling "Umbreon VMAX Alternate Art sold price",  
**I want** a public page showing per-finish TCGplayer + eBay sold with last updated time,  
**So that** I get accurate data without sign-up — and I'm nudged to create a free account for Hot 24 and charts.

**As a** search engine crawler,  
**I want** stable canonical URLs and structured data,  
**So that** pages index for `{name} {set} {number} reverse holo price` queries.

---

## Existing Repo Assets

- All pricing data tables (global read)
- `CardDetailPage.tsx` — extract presentational `CardPricingPanel` component
- MVP-06 trust signals
- 32k+ catalog for URL space

---

## Scope

**In:** Public routes `/p/{slug}` or `/card/{uuid}/price` with SSG/ISR or SSR; logged-out read-only pricing (no BIN for anonymous or Free rules); canonical URL; sitemap.xml generation (prioritize hot movers + high-volume); Schema.org Product/Offer where ToS allows; CTA Sign up; CDN cache headers; rate limit anonymous reads.

**Out:** Full operator UI; user-triggered refresh; exposing queue controls; multi-language.

---

## Acceptance Criteria

1. Anonymous user loads public card page without auth — sees sold + TCGplayer per finish (policy: sold OK public, BIN gated — confirm legal).
2. `updated_at` + `sample_size` visible (MVP-06 parity).
3. Sitemap lists ≥Hot 24 + top 10k by activity initially; cron expands weekly.
4. Canonical tag prevents duplicate content for uuid vs slug routes.
5. Lighthouse SEO score ≥90 on sample page.
6. No service_role keys in client bundle; use anon RLS policy `select` on public pricing views.

---

## Business Rules

1. **Do not expose** internal ingest controls or force-enqueue on public pages.
2. Public data is **read-only**; same single-writer sold pipeline.
3. Rate limit: Cloudflare or Supabase edge — prevent scraping entire catalog in hours.
4. eBay/TCGplayer attribution required (MVP-06).
5. Slug must resolve uniquely — fallback 301 to uuid route on collision.

---

## Technical Notes

### Architecture options (agent must pick one)

| Option | Pros | Cons |
|--------|------|------|
| A) Vite SSR + vite-plugin-ssr | Reuse React components | More setup |
| B) Separate Next.js app `listing-public/` | Best SEO ergonomics | Second deploy |
| C) Supabase Edge HTML template | Single deploy | Harder component reuse |

**Recommend B or A** — extract shared `CardPricingPanel` to `packages/ui` or duplicate minimally for speed.

### RLS migration

```sql
create policy "anon read sold comps"
  on public.market_sold_comps for select to anon using (true);
-- Tighten BIN if needed: anon denied
```

### Slug table

```sql
create table public.card_public_slugs (
  pokemon_card_image_id uuid primary key references pokemon_card_images(id),
  slug text unique not null,
  updated_at timestamptz default now()
);
```

Generate slug: `{name}-{set}-{number}` sanitized.

---

## Questions & Follow-ups

1. **BIN comps on public pages?** Legal + competitive — recommend Pro-gated only.
2. **Separate domain** `prices.example.com`?
3. **Index all ~32,500 URLs day one?** Stagger — hot + search console priority.
4. **Open Graph images** — card image from `pokemon_card_images.image_url`?

---

## Time Breakdown

| Task | Days |
|------|------|
| SSR/SSG scaffold + routing | 5–7 |
| RLS + public API surface | 2–3 |
| Slug + sitemap generator (edge cron) | 3–4 |
| Component extract + SEO meta | 3–4 |
| Rate limit + cache | 2–3 |
| **Total** | **15–20d (3–4w)** |
