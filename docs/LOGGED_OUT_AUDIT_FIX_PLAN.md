# Logged-out audit — fix plan

Work queue for the findings from the 2026-09-16 logged-out audit of branch
`ui-main-audir`. Every item below was reproduced in a browser (Playwright,
light + dark, 1440px + 390px) or measured against prod with the anon key;
each carries the evidence that justified it so a future reader can re-check
rather than re-litigate. Delete this file once the boxes are closed.

Already fixed on this branch (not repeated below): research-tab stacking
(`ca0b3af`), `/billing` hash loss (`ca0b3af`), logged-out theme toggle
(`879b0e5`). The signed-in findings shipped in `d206006`.

## Correction — one earlier finding was wrong

**"SM - Unified Minds / SM - Unbroken Bonds / Detective Pikachu are missing
set logos" is withdrawn.** It was an artifact of screenshotting mid-scroll
before lazy images loaded. Re-measured after a full scroll + settle: 149
set-tile images, **0 broken, 0 pending**, and all three sets have populated
`logo_path`s. No action. The real (cosmetic) gap is item P4-1.

---

## P0 — Trust. Ship before promoting the branch.

### P0-1. "N verified sales" is printed under an "Asking" badge
- **Where:** `listing-admin/src/CardPricingPanel.tsx:289`.
- **Evidence:** a sealed Booster Box shows the `Asking` badge and
  "25 verified sales" directly beneath it. For `browse_estimate` the sample
  counts ACTIVE LISTINGS (25 is exactly eBay Browse's page cap), not sales.
- **Why it matters most:** this panel is shared with the `public-pages` Astro
  build, so the false claim reaches indexed SEO pages. The whole product
  positions itself on sold-vs-asking honesty; this is the one place it states
  the opposite.
- **Fix:** replace the hardcoded noun with the existing
  `soldSampleCountLabel(source, sampleSize)` (`soldCompSource.ts:404`), which
  already returns "N listings" for asking sources and "N sales" otherwise —
  the catalog tiles use it. Returns `null` when there is no count: omit the
  clause, never fall back to a generic one.
- **Risk:** very low; pure display, helper is unit-tested.
- **Verify:** a sealed product + a `browse_estimate` single read "listings";
  a PPT/observed comp still reads "sales"; a PriceCharting comp (null sample)
  prints no clause. Add a `CardPricingPanel` case for the asking path.
- **Effort:** ~30 min.

### P0-2. `/deals` presents a 100-row slice as the whole inventory
- **Where:** `listing-admin/src/useDealFinder.ts:76` (`PAGE_SIZE = 100`, a bare
  `.limit()` with no pagination), label rendered in `DealsPage.tsx`.
- **Evidence (prod):** `market_deal_finder` holds **2,214** rows. The page
  says "100 listings under comp" and that number is **identical under every
  filter combination** (min discount 20→50%, min price, comp confidence,
  sort) because every slice still exceeds 100. Separately **1,124 of 2,214
  (51%) have a BIN older than 7 days** — the top result by discount read
  "listing seen 11d ago".
- **Fix (three parts):**
  1. Get the true count with a `head: true` count query and label it
     honestly: "showing top 100 of 1,893".
  2. Add pagination or a load-more so the other ~2,100 rows are reachable.
  3. Decide on staleness: either sort stale BINs down or surface the age more
     prominently. The view already gates at 14d
     (`deal_finder_max_bin_age()`), so this is presentation, not a gate change.
- **Risk:** low-medium. An exact count on a 7-join view is expensive — use
  `count: "estimated"` (the codebase's own convention) or accept the head cost
  at this row scale; do NOT add `count: "exact"` to the row query itself.
- **Verify:** change each filter and watch the count actually move; page to
  the end; confirm no new 4xx.
- **Effort:** ~half a day.

---

## P1 — Accessibility. Cheap, and two are blocking-class.

Run `axe-core` before/after; current baseline is recorded per item.

### P1-1. 100 unnamed links on `/deals` (serious)
- **Where:** `listing-admin/src/DealCard.tsx:29` — `<Link className="deal-card-thumb">`
  wrapping `<img alt="">`, so the link has no accessible name. One per deal.
- **Fix:** give the thumbnail link an `aria-label` (the card name + set), or
  mark it `aria-hidden`/`tabIndex={-1}` since the adjacent title link already
  navigates to the same place — the latter also removes 100 redundant tab
  stops. Prefer the second.
- **Verify:** axe `link-name` violations on `/deals` → 0.
- **Effort:** ~15 min.

### P1-2. Catalog SET `<select>` has no accessible name (critical)
- **Where:** `listing-admin/src/PokemonDashboard.tsx:1408` — the visible "SET"
  text is a styled `div`, not a `<label for>`, and the select has no
  `aria-label`.
- **Fix:** add `aria-label="Set"` (and audit the sibling SERIES / CARD # /
  PROMOS selects for the same omission while in there).
- **Verify:** axe `select-name` → 0; screen-reader announces "Set, combo box".
- **Effort:** ~15 min.

### P1-3. Flagged sold prices fail contrast at 2.35:1 (serious, 13 nodes)
- **Where:** `listing-admin/src/styles.css:2777` — `.sold-value--flagged { opacity: 0.4 }`.
- **Evidence:** axe measured `#a5a9b1` on `#ffffff` = **2.35:1**, below even
  the 3:1 large-text bar. The cause is the blanket `opacity`, not a colour token.
- **Fix:** drop `opacity` and set an explicit muted-but-legible colour
  (≥4.5:1; the `--cg-text-muted` family is already the documented "lightest
  legible muted" per invariant #10). **Keep the dotted underline + ⚠**, which
  are the real "under review" signals and do not depend on dimming.
- **Risk:** low, but touches a deliberately-designed distrust treatment —
  keep the semantics, change only the legibility.
- **Verify:** axe `color-contrast` on `/catalog` → 0; re-check in dark mode,
  where the same rule applies over a dark surface.
- **Effort:** ~30 min.

### P1-4. Missing document structure (moderate)
- **Evidence:** `/catalog` and `/card/:id` have **no `<main>` landmark and no
  `h1`**; `/card/:id` additionally reports a **duplicate `banner` landmark**
  (the global `SiteHeader` plus the page's own `cd-header`); 34–69 nodes per
  page sit outside any landmark.
- **Fix:** wrap each route body in `<main>` (once, in the routing shell or per
  page — pick one and be consistent), promote each page's title to `h1`, and
  give the card-detail sub-header a non-banner role.
- **Risk:** low, but it is a cross-page structural change — do it as its own
  commit so a regression is easy to bisect.
- **Verify:** axe `landmark-one-main`, `page-has-heading-one`,
  `landmark-no-duplicate-banner`, `region` all → 0 on `/`, `/catalog`,
  `/deals`, `/card/:id`, `/auth`.
- **Effort:** ~half a day across pages.

---

## P2 — Layout and weight

### P2-1. Card detail overflows horizontally on mobile (23px)
- **Evidence:** at 390px, `document.scrollWidth - clientWidth = 23`. Offenders
  measured at 397px wide inside a 390px viewport: `.cd-name-block`,
  `.cd-card-meta`, `.cd-collection-panel`; the CARD NUMBER meta tile visibly
  clips. `/catalog`, `/deals`, `/sets` all measure **0** overflow, so this is
  isolated to the `cd-*` block.
- **Fix:** constrain the `cd-*` grid/padding at the ≤900px breakpoint
  (`min-width: 0` on the grid children is the usual culprit fix for a
  CSS-grid/flex child refusing to shrink).
- **Verify:** re-measure overflow = 0 at 390/414/360px; screenshot the meta grid.
- **Effort:** ~1–2 h.

### P2-2. Font migration is incomplete (invariant #10)
- **Evidence:** `space-grotesk-700-latin.woff2` **downloads on every page**
  (home, catalog, card detail, deals) in the production build. `styles.css`
  contains **51** hardcoded `"Space Grotesk"` declarations — the `cg-set-*` /
  modal block, which the feedback FAB pulls onto every route. `fonts.css`
  still declares **22** legacy `@font-face` rules (Space Grotesk/Mono, Inter,
  Nunito) and `dist/fonts` ships 1.5MB.
- **Consequence today:** header chrome renders Bricolage while set-completion
  and modal surfaces render Space Grotesk — two brand faces at once.
- **Fix:** replace the hardcoded families with `var(--font-display)` /
  `var(--font-mono)`, then delete the unreferenced `@font-face` blocks and
  their `.woff2` files. Update `docs/BRAND_GUIDE.md` in the same change
  (invariant #7).
- **Risk:** medium — 51 sites, purely visual, easy to miss one. Do it as one
  mechanical commit and take before/after screenshots of the set-completion
  page, the feedback modal and the CSV-import modal.
- **Verify:** no `space-grotesk`/`inter`/`nunito` request in a production
  network trace; `grep -c '"Space Grotesk"' styles.css` → 0.
- **Effort:** ~half a day including the visual pass.

### P2-3. Header deals badge is wasteful
- **Evidence:** one **aborted** `HEAD market_deal_finder` request on every page
  load (present in the production build, so not a dev artifact), and
  `useHeaderBadges.ts:28` uses `count: "exact"` — forcing full evaluation of a
  7-join view purely for a nav badge, against the codebase's own
  `count: "estimated"` convention.
- **Fix:** switch to `count: "estimated"`, and let the badge cap display at
  99+ as it already does. Investigate the abort (likely a React 18 double-effect
  or an unkeyed refetch) — it is harmless but it is a wasted round trip on
  every single navigation.
- **Verify:** production trace shows one successful badge request, no abort.
- **Effort:** ~1 h.
- **Resolved 2026-12-20 (differently):** by Dec the exact count hit the anon
  8 s `statement_timeout` (57014) on every page load, so the badge always read
  0 while holding a connection through the home page's critical path.
  `count: "estimated"` was NOT used — PostgREST runs an exact count whenever
  the planned estimate is under `max-rows`, and `count: "planned"` timed out
  live too. The badge now reads `select=pokemon_card_image_id&limit=100`
  (unordered, ~0.4 s live) and counts rows; the header's existing 99+ cap
  makes that lossless (`useHeaderBadges.ts`, `DEALS_BADGE_CAP`).

---

## P3 — Small correctness and polish

| # | Item | Where | Fix | Effort |
|---|------|-------|-----|--------|
| P3-1 | Name sort chip's **first click sorts Z→A** | `catalogFilters.tsx:25` | add `first: "asc"` (the chip descriptor supports it; price legitimately defaults desc) | 5 min |
| P3-2 | Release-day disagreement: sealed hero says "Latest release: Pitch Black (Jul 17)" while products released **today** show below it | `HomePage.tsx` `useLatestSealedFeature` (`release_new` pushes `is_unreleased` to the back) | align the sealed hero's "latest" definition with the cards hero / Notable section; recurs every release day, self-heals next day | 1–2 h |
| P3-3 | Pagination caps at 50 pages while the label says "of 23,870" | `PokemonDashboard.tsx:1046` (`MAX_DASHBOARD_PAGES_UNFILTERED`) | keep the perf guard, make the label honest ("first 1,500 of 23,870 — narrow with a filter") | 30 min |
| P3-4 | Two identically-labelled **Cards/Sealed** toggles visible at once on `/search` (header domain switch + page tabs) | `SiteHeader.tsx` / `SearchPage.tsx` | relabel one, or hide the header domain switch on `/search` | 30 min |
| P3-5 | `DealsPage` renders inside `className="billing-page"` — dead class from the removed BillingPage | `DealsPage.tsx:37` | rename to a deals-specific class | 10 min |
| P3-6 | **Doc drift** in `CLAUDE.md`: clearing header search on `/search` now exits to `/` and F5 on `/search?q=` drops the query — both deliberate in code, both contradict the doc | `CLAUDE.md` /search + SiteHeader rows | update the doc (or revisit the UX — losing results on clear is debatable) | 20 min |

---

## P4 — Data and weight (lower urgency)

### P4-1. 63 of 213 sets have no image row (30%)
- **Measured:** `pokemon_card_set_summary` 213 sets vs `pokemon_set_images`
  150 rows. The gap is **concentrated in promo / supplemental / box-product
  sets** (Battle Academy, Blister Exclusives, Burger King Promos, Best of
  Promos, BW Trainer Kits…), which TCGdex may genuinely not publish logos for.
  Tiles fall back to the gradient placeholder **by design**.
- **Fix:** re-run `listing-pipeline/cli/dump-tcgdex-set-images.ts`, append new
  rows to `tcgdex-set-image-map.tsv`, and ship a data migration for whichever
  of the 63 TCGdex actually has. Accept the remainder as permanent placeholders.
- **Note:** requires a `supabase db push`, which is a manual operator step.
- **Effort:** ~2 h + operator apply.

### P4-2. Page weight
- **Measured (production build):** 247kB monolithic CSS on every route; home
  pulls ~2.9MB of card images cold; `index.js` 558kB (161kB gzip). Route
  splitting already works well (Recharts 369kB loads only for paid chart
  viewers).
- **Fix (if it becomes a complaint):** responsive/smaller TCGplayer image
  variants for grid thumbnails, and split the CSS per route. Fine on desktop,
  heavy on cellular.
- **Effort:** 1+ day; defer until there is a real signal.

---

## Suggested sequencing

1. **Commit A — trust:** P0-1. Smallest change with the largest credibility payoff.
2. **Commit B — a11y quick wins:** P1-1, P1-2, P1-3 (+ P3-1, P3-5 as freebies).
3. **Commit C — deals:** P0-2 (count + pagination + staleness presentation).
4. **Commit D — mobile:** P2-1.
5. **Commit E — landmarks:** P1-4 (own commit; cross-page).
6. **Commit F — fonts:** P2-2 (mechanical; own commit + visual pass).
7. **Then:** P2-3, P3-2/3/4/6, P4-1.

After B, D and F, re-run the browser pass (light + dark, 1440 + 390) and the
axe sweep; after C re-check `/deals` counts against prod. The frontend suite
(1000 tests) should stay green throughout — add cases for P0-1 and P3-1.
