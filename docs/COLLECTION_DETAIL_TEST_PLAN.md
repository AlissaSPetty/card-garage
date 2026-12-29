# `/collection` detail page — test plan (2026-07-26)

> Superseded by the collector redesign (2026-12-29, `docs/design/collector-redesign/`); the screens it describes no longer exist.

Companion to `TEMP_HANDOFF_COLLECTION_DETAIL_2026-07-26.md`. The page ships with 70 automated
cases (52 metrics + 10 holdings + 8 page) and **has never been opened against real data**. This
file is the checklist for closing that gap: §1 is the manual pass, §2 is the DB-backed suite that
now exists, §3 is what nothing covers.

Automated suites to run first — all must be green before manual testing starts:

```bash
cd listing-admin && npx tsc --noEmit && npx vitest run   # 404 cases
npm test                                                 # root Jest, 175 cases
RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration
```

---

## 0. Pass log

**2026-07-26 — first browser run.** Driven through headless Chromium against local
Supabase seeded with a synthetic collection (34 holdings incl. 3 sealed products and 3 PSA
slabs, ~40 cards over 3 sets, sold comps at mixed source/confidence, BIN on ~60%, 90 d of
snapshots with the oldest 20 left `graded_value_cents` NULL, priced and unpriced lots), plus
free-tier and empty-collection accounts. Result: **paid 22/22 automated checks**; the free and
empty accounts' remaining "failures" are modules correctly absent. Re-run at **431 holdings** —
past the measured ~250-id URL ceiling — still 22/22 with zero console errors.

**2026-07-26 — bundle audit + second browser run.** The design bundle was extracted to
`docs/design/collection-detail-bundle/` (it had existed only inside a zip; the hi-fi file is the
design source of truth). Auditing the shipped page against it turned up one unbuilt interaction
and one acknowledged gap, both now closed:

- **Quick-add.** "Search field doubles as quick-add — typing an unowned card offers to add it"
  was never built; the field only filtered. Now offers up to five unowned catalog matches with a
  button per finish (guessing the finish would mis-value the holding), writing through
  `collection_add_lot()`. Verified in-browser: a 2-character prefix offers nothing, an owned card
  is never offered, sealed shows "+ Add" with no finish, and the added row carries its "(est.)"
  basis. That last one failed on the first run — the mutation invalidated the quantity keys but
  not `portfolio-valuation-lots`, so the row appeared instantly with a blank basis.
- **Error states** (listed under the bundle's "Not yet designed"). `usePortfolioValuation`
  swallowed every query error, so a failed read produced zero lines and the page showed the
  first-run empty state — telling a collector with a full collection that they owned nothing.
  Verified by aborting the cards request in a fresh browser context: the page now says the read
  failed, offers a retry, and suppresses the header's holding count and freshness chip. A
  partial failure (pricing inputs only) still paints, with an inline "totals are incomplete"
  notice.

**Settled against the bundle (2026-07-27, operator decision):** collection CSV export has been
**removed from the app entirely** — button, serializer and tests — matching the bundle's
"Deliberate omissions". Empty states, loading skeletons, free-tier lock treatment and error states ship as built, **flagged
pending design review** rather than reverted; the page is usable now and each is a leaf component
design can restyle without structural change.

Defect found and fixed:

1. **The secondary-route header was completely unstyled.** `.app-header-left` /
   `.app-header-right` / `.app-title-link` / `.header-nav-link` are used by `/collection`,
   `/alerts`, `/billing`, `/deals` and `/settings` and had **no CSS anywhere in the repo**, so
   the nav rendered as browser-default underlined links butted together — literally
   "CollectionAlertsBilling" — and the brand as a blue hyperlink. Pre-existing and app-wide,
   not introduced by the rebuild; caught only because this was the first time anyone loaded
   the page. Rules added to `styles.css`.
Confirmed working in-browser: the hero total and its `total − sealed` agreement with the
homepage widget; chart paths finite across every range; the donut closing at 100%; set
completion `12 of 44` with the base/art toggle and no fraction over 100%; `(est.)` basis
labels; sealed rows carrying no finish tag; the sealed scope dropping the completion panel;
free tier locking history/alerts/grading visibly with a disabled range selector;
the empty state; no refresh control; no horizontal overflow at 1440/900/390; both themes.

**Still not verified by anything:** every claim in §1 that needs a human eye rather than an
assertion — visual polish, chart smoothness, hover tracking, colour/contrast judgement — and
all of the above against **production data**, where card names, finishes and comp coverage are
messier than any fixture. §1.7's "check a set whose real counts you know" in particular is
still open: the seeded denominators were correct, but that proves the arithmetic, not the
catalog.

---

## 1. Manual pass

Tick each box. Where a step says *expected*, that is the pass condition — anything else is a
finding worth writing down with the account and card involved.

### 1.0 Setup

- [ ] Local or preview build signed in as an account with a **real collection** (≥ 20 holdings,
      at least one sealed product, at least one graded slab, at least one card with a logged
      cost basis and one added with no price).
- [ ] A second account on the **free** tier.
- [ ] Note the collection's total from the homepage widget and the old page's number before
      starting — §1.2 compares against them.

### 1.1 Smoke

- [ ] `/collection` loads signed in; no console errors, no module stuck on a skeleton.
- [ ] Logged out, `/collection` redirects to `/auth?next=/collection` and returns after sign-in.
- [ ] Both themes. The page's tokens are declared for light and dark on `.cg-cd`; the design
      bundle was dark-only, so **light is the higher-risk theme** — check every module, not just
      the hero.
- [ ] **No refresh control anywhere** (invariant #2). "Updated N ago" is the only freshness
      affordance. There is a test asserting this; confirm nothing in the real render contradicts it.

### 1.2 Portfolio hero

- [ ] Total matches the homepage `CollectionQuickViewWidget` and the pre-rebuild number.
- [ ] Chart draws from real `portfolio_value_snapshots`. A brand-new account with one snapshot
      should degrade to a "not enough history" state, not a broken axis.
- [ ] 7D / 30D / 90D / ALL re-slice the series; the all-time-high marker is taken over the **full**
      series, not the visible slice (tested pure — confirm it visually).
- [ ] Hover marker tracks the pointer and reads the right date/value.
- [ ] **Raw vs graded split is plausible and never negative.** Much lower risk since 2026-07-26:
      `usePortfolioHistory` now selects `graded_value_cents` instead of deriving it, so the
      rounding drift that could push the band negative is gone. What is left to eyeball is the
      **pre-Phase-4 fallback** — snapshots written before the column existed still derive
      `total − (singles + sealed)`, so on an older account check the join between the derived
      early segment and the real later one for a visible step that isn't a real value change.
- [ ] 4-stat strip figures agree with the holdings list below (spot-check two).

### 1.3 Value confidence

- [ ] The % is defensible against the trust meters the catalog grid shows for the same cards.
- [ ] Receipts panel expands and names its inputs.
- [ ] A card whose sold comp was **rechecked but still empty** must not read as stale — freshness
      is `coalesce(last_checked_at, updated_at)`. Pick a card with an old `updated_at` and a
      recent `last_checked_at` from the DB and confirm the row's trust glyph.

### 1.4 Where value sits / breakdowns / movers

- [ ] Donut + legend: series / set / card switch all populate; percentages sum to 100 with the
      remainder bucket present (never a silently truncated tail).
- [ ] **Every segment, bar and legend row prints its own value.** Colour alone cannot carry the
      reading on `--cg-surface` — same finding as the `/admin` guard widget. Do not accept a
      "tidier" layout that drops labels.
- [ ] Movers: a card with no recorded 24h move is absent, not shown at 0.00%.
- [ ] Movers sparkline is the 90-day TCGplayer series (the design mocked an intraday line we
      don't store). **Free tier gets price + delta and no sparkline element at all** — verify that
      reads as deliberate, not as a broken empty box.
- [ ] A card's 24h delta is counted once across finishes (tested pure; confirm no double-count on
      a card you own in two finishes).

### 1.5 Sell or grade

- [ ] Table populates for raw holdings only — no "should you grade this" row against a slab.
- [ ] Re-ranking toggle changes the order and the header reflects the active ranking.
- [ ] Numbers are **conditional per grade** ("if it grades PSA 10…"), never a prediction of the
      grade a card would get. Confirm the copy makes that unambiguous.
- [ ] Assumptions come from `DEFAULT_GRADING_ASSUMPTIONS` and are not editable here; the pointer
      to the card detail page for editing them is present and correct.

### 1.6 Alerts & watchlist

- [ ] Owned + watchlisted cards resolve with art and price; a watchlisted card you don't own
      still renders (it comes from a separate fetch).
- [ ] Free tier sees the locked panel with an explanation and upgrade CTA — **locked ≠ hidden**.

### 1.7 Set completion

- [ ] **Check one set whose real counts you know.** Base/art is derived by parsing the printed
      fraction ("238/191" → above the set size → secret). A number with no denominator counts as
      **base** by design, because the alternative shrinks denominators and inflates every
      percentage. Expect this to be wrong for vintage/promo sets — record which ones.
- [ ] The base / +art toggle re-keys numerator and denominator together (it is page-level state
      for exactly this reason); the fraction never goes above 100%.
- [ ] **Sealed scope drops the panel entirely.** Sealed has no set-completion concept.

### 1.8 Holdings list

- [ ] Search finds a card that sits deep in the list (filtering runs over the full set, not the
      loaded page) — search for something on "page 40" without paging there first.
- [ ] Each group option and each sort option.
- [ ] Hide bulk toggle.
- [ ] LOAD MORE pages at 25 and keeps the active search/sort.
- [ ] Steppers: raw + / −, **graded** + / − (routes to a different hook — `useGradedCollection`),
      and **removing a last copy prompts for confirmation**.
- [ ] Every row shows "growth since added" (the design's replacement for the per-line P&L column).
- [ ] A holding added with **no purchase price** shows an **"est."** tag; an estimated basis must
      never be presented as a purchase price.
- [ ] Sealed rows carry **no finish tag**; no module aggregates value across finishes.
- [ ] Lowest BIN column: check how often it reads "—". BIN is matched on `cardId::cardType`, so a
      finish-label mismatch shows "—" rather than a wrong number — but *too* often "—" is itself
      the finding.

### 1.9 Scope filter

- [ ] All / Singles / Sealed. Scope is applied once in the container, so **every module must move
      together** — a module still showing all-scope numbers under "Sealed" is a real bug.

### 1.10 Tiers

| Tier | Expected |
|---|---|
| Free | Locked: history range selector, grading columns, alerts, sparklines. Live: total value, confidence banner, holdings, BIN column, liquidity. |
| Paid | Everything unlocked. |
| Operator | Same as paid (operator bypass). |

- [ ] Free tier shows **no sparkline element** rather than an empty one.
- [ ] Graded prices are server-enforced (RLS) — a free account's graded module renders locked,
      and the underlying query returns zero rows rather than erroring.

### 1.11 Responsive

- [ ] 1440 desktop · ~900 tablet · 390 mobile.
- [ ] At 390: single column, 44×44 steppers, two-line holding rows, bottom nav visible, **no
      horizontal page scroll** — wide tables scroll inside their own container.

### 1.12 Edge cases

- [ ] **Empty collection** — top-level empty state.
- [ ] **2 cards, no history** — several "not enough data" branches only ever exercised in jsdom.
- [ ] A holding whose card row is missing from `pokemon_card_images` is silently skipped by the
      valuation hook (pre-existing). Confirm the totals still reconcile.
- [ ] **A large collection.** See §3 — this is the highest-risk untested path.

### 1.13 Regression (outside this page)

- [ ] Homepage collection widget (`useCollectionQuickView`) after the `usePortfolioValuation`
      widening.
- [ ] CSV import round-trip (`CollectionCsvImportModal`).
- [ ] Card detail page steppers and lot list still write through the same RPCs.

---

## 2. Integration suite

`__tests__/integration/collectionDetail.integration.test.ts` — 20 cases, DB-backed, opt-in.
**Last run 2026-07-28 against local Supabase at migration `20260925020000`: 20/20 pass** (whole
integration project: 8 suites / 82 cases, all passing).

```bash
supabase start && supabase migration up
RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
  npm run test:integration
```

It covers what jsdom cannot: the real column shapes and the real RLS posture behind the six
enrichment reads in `collection/useCollectionInsights.ts` plus the two selects
`usePortfolioValuation.ts` widened for this page.

| Group | What it pins |
|---|---|
| Widened selects | `OWNED_CARDS_SELECT` / `SOLD_COMPS_SELECT` still resolve — a dropped or renamed column fails the **whole page**, not one module. `rarity` + the delta magnitude/sign pair recombine via `signedDeltaCents()`; **null delta ≠ zero**. |
| Freshness | A recheck bumps only `last_checked_at`; reading `updated_at` alone reports the row stale forever (6,605 false stale on prod vs a true 68). |
| BIN | Keyed per `card::finish`, never across finishes (`market_rss_cards_pokemon_finish_uidx` is the table's shape). Readable **anonymously** — every row is an affiliate link, so gating it gates the affiliate surface. |
| Sales velocity | 30-day window sums `quantity`; older sales excluded. |
| Graded candidates | **Server-enforced** paid-only: paid sees rows, free sees zero rows **and no error**, so the module renders locked rather than broken. |
| Sparklines | The tcgplayer series reads out of `card_price_history` in ascending order — and the price-history gate is **UI-only**, asserted explicitly. If that test starts failing, the server posture moved and the UI gate must be re-read. |
| Set catalog | Only numbered cards form the denominator; the sealed product (no `card_number`) can't inflate it. Base-vs-art keying incl. "103/102" → art and a promo-style number → base. |
| Watchlist | Owner-only RLS (another user asking for the owner's rows gets zero, not an error); the unowned watched card's display row is readable. |
| Portfolio snapshots | Owner-only RLS, and the hero's derived graded band (`total − singles − sealed`) equals `graded_value_cents`, including a null pre-Phase-4 row → 0, never negative. |
| Scale guards | A 120-id `.in()` chunk succeeds, `ID_CHUNK` has headroom under the measured wall, and a 300-card collection reads back complete when chunked while the unchunked read fails (§3). |
| **Sealed catalog** (2026-07-27) | `pokemon_sealed_products_browse` resolves the six-column select `useSealedInsights` makes, and `sealed_product_category()` returns each of the six ids plus `null` for the Other bucket — the frontend must READ the category, never re-derive it. The view excludes a bulk **case** SKU that the ownership predicate still counts, so an owned case has sealed value and no enrichment row (→ Other, by design, not a bug). Anon-readable. Ghost paging is byte-identical across repeat reads under the price+id total order. Sealed sold comps key on `card_type = 'Normal'`. |

---

## 3. The `.in()` ceiling — measured, then fixed

`usePortfolioValuation` used to pass **every** owned card id in a single
`.in("id", ownedCardIds)`. Probed against local Supabase on 2026-07-26:

| ids | result |
|---|---|
| 200 | ok |
| 250 | **`URI too long`** |

An account with roughly **250+ distinct owned cards failed the valuation query outright** — and
because the hero, confidence banner, movers, holdings and every enrichment key ride on that one
hook, it took the **entire page** down, not one module. The same limit applied to the
sold-comps and graded-summaries `.in()` calls beside it.

**Fixed 2026-07-26:** all three now go through `chunkedIn()` — `ID_CHUNK` = 120 ids per request
(matching `collection/useCollectionInsights.ts`), each chunk paged with `.range()` to 1000 rows
and ordered so the paging is stable. Regression test: *"chunked at 120, a 300-card collection
reads back complete"* in the integration suite — it seeds 300 cards, asserts the unchunked read
still fails, and asserts the chunked read returns all 300 exactly once (a chunk boundary that
drops or duplicates a holding would silently misstate the portfolio total).

§1.12's "large collection" check stays on the manual list — the fix is verified against local
Kong, and hosted gateway limits may differ.

**The two other callers were fixed the same day** (2026-07-26), so §1.13's regression checks now
cover new code rather than known-broken code:

- `useCollectionQuickView.ts` (the homepage widget) — its owned-rows, set-totals and
  sealed-category reads are chunked. Chunking the set-totals read also fixed a silent
  undercount: it tallies rows client-side and was unpaged, so any set total past PostgREST's
  1000-row response cap was simply missing.
- `pokemonDashboardGridFetch.ts` (the catalog's owned / not-owned filters) — past 120 ids,
  **owned** fetches every matching row in chunks and sorts + paginates client-side via
  `gridRowComparator()` (which mirrors the SQL `.order()` chains; `total` becomes exact rather
  than estimated), and **not-owned** drops the exclusion and filters the fetched page in the
  client. The not-owned page deliberately renders a few tiles short rather than refilling to a
  full 30, because refilling shifts every later page's offset and duplicates rows. Worth an
  explicit look on a big collection: **check pages 1→3 of the not-owned filter for duplicates
  and for owned cards leaking through.**

Two paged reads in `useCollectionInsights.ts` were also missing an `.order()`, which makes
`.range()` paging undefined past the first page — `market_observed_sales` (would mis-state a
card's 30-day sale count) and the set catalog (would shift the completion denominator). Both now
order on a unique column. Only visible on collections large enough to page, i.e. §1.12's case.

## 4. What automation now covers, and what it still can't

Added 2026-07-26, closing most of what this section used to list as uncovered:

- `collection/useCollectionInsightsQueries.test.tsx` (11) — the six enrichment hooks executed,
  not just their helpers: ids actually chunked at 120 before they reach the URL, paged reads
  keep paging, results come back as real `Map`s keyed the way the modules index them, the
  30-day velocity window is really 30 days, and the paid gates issue **no request at all**.
- `collection/PortfolioHero.test.tsx` (9) — the rendered SVG. Path `d` data stays finite on a
  flat series, an all-zero series and a single point (a `NaN` in a `d` renders an empty box with
  no error anywhere else), no chart renders for a free account, and the donut's conic gradient
  starts at 0%, never goes backwards, and is pinned to exactly 100% so no bare wedge shows.
- `CollectionPage.test.tsx` grew the export cases (tier gating, and that export ignores scope).
- `pokemonDashboardGridFetch.test.ts` — `gridRowComparator` against each `.order()` chain,
  including nulls-last in **both** directions. That case caught a real bug on the way in:
  negating the comparator for a descending sort also flipped nulls to the front.

**Still eyes-only:** every CSS/layout claim in §1.11, the chart's visual smoothness and hover
tracking, colour/contrast in both themes, and whether the numbers are *right* rather than merely
finite — which is what §1 exists for.

---

## 5. Sealed products view (added 2026-07-27) — **not yet run**

The Sealed tab swaps in its own module set. Nothing below has been opened in a browser.

Seed a collection with sealed holdings across **several categories**, including one
**uncategorised** product (e.g. a Build & Battle box) and one owned **"case"** SKU — the two
cases where the taxonomy and the ownership predicate disagree on purpose.

### 5.1 Module set

- [ ] Picking **Sealed** renders: Sealed value hero · Value confidence · Where value sits
      (by product line) · Highest-value products · Value by product line · Movers today +
      Held longest · Alerts & watchlist · Sealed holdings.
- [ ] **Sell or grade** and **Set completion** are absent, not empty.
- [ ] The scope control is hidden entirely for a collection with no sealed product.
- [ ] The header states the sealed rule verbatim, ending "factory-sealed only."

### 5.2 Totals agree

- [ ] Hero total = donut hole total = sum of the bars = sum of the holdings groups.
- [ ] The uncategorised product and the owned case both land in **Other**, and Other's value is
      included in every one of those four figures.
- [ ] Share-of-collection is sealed ÷ **whole** collection, not ÷ itself.

### 5.3 OWNED / ALL SEALED

- [ ] Flipping to ALL SEALED appends NOT OWNED rows and re-counts **every** group meta *and*
      the footer ("Showing 11 of 4,412 tracked products").
- [ ] The toggle survives a Singles ↔ Sealed switch **and** a page reload.
- [ ] Movers today and Held longest each show a read-only `OWNED ONLY` chip.
- [ ] LOAD MORE appends the next page rather than replacing the list.
- [ ] Stepping a NOT OWNED row up from 0 adds the product **and creates a lot row** — check
      `user_collection_card_lots`, not just the quantity.

### 5.4 Honesty of the numbers

- [ ] A product with no sold comps says "no sold comps yet" rather than showing a confident price.
- [ ] A product priced off `browse_estimate` says "asking prices only" — never a comp count.
- [ ] Expect most holdings to sit in the estimated band: sealed only entered the sold queue on
      2026-07-25 at priority 40. That is correct behaviour, not a defect.
- [ ] The MSRP footer row is **absent** unless a holding actually has `retail_price_cents`.

### 5.5 Charts

- [ ] The Sealed chart plots the sealed band; **Singles** now plots `total − sealed`; All is
      unchanged. Each chart matches the total printed above it.
- [ ] There is exactly one band and **no legend** under Sealed, and the callout is a plain
      change figure with no per-product-line attribution.
- [ ] A free-tier account sees the history **lock**, not an empty chart.

### 5.6 Layout and states

- [ ] Light **and** dark, at 1440 and 390.
- [ ] At the narrowest width, test with the longest real product name ("Prismatic Evolutions
      Booster Bundle"), not sample data — names truncate, values never do.
- [ ] The per-row comps basis stays visible at 390px.
- [ ] Steppers are 44×44 on mobile.
- [ ] A forced failed price fetch shows the **error** state, not the first-run empty state.
- [ ] The loading skeleton shows the sealed module set, so nothing jumps when data lands.
