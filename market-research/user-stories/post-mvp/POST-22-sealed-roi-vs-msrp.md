# POST-22 — Sealed ROI vs. MSRP

| Field | Value |
|-------|-------|
| **Story ID** | POST-22 |
| **Priority** | Post-MVP #22 |
| **Estimate** | **S — 3–5 days** for the badge; the leaderboard waits on coverage (see Blocker) |
| **Difficulty** | 3.0 / 10 for the feature, **7.0 / 10 for the data sourcing it depends on** |
| **Depends on** | **Partially unblocked (2026-12-22)** — MSRP source shipped, coverage 14% (see Blocker) |
| **Displaces** | PriceCharting sealed pages; the "is this booster box up since release?" spreadsheet |

---

## User Story

**As a** seller or collector holding sealed product,
**I want to** see how far a box/ETB/bundle has appreciated above its original retail price,
**So that** I can tell at a glance which sealed inventory is worth holding versus flipping,
without looking up what each product cost at launch.

---

## Competitive Context

Sealed appreciation-since-retail is a story no competitor tells well: PriceCharting shows
sealed price history but not the retail baseline, and the collection apps (Collectr, Dex)
treat sealed as just another line item. The sealed dashboard already exists here — this is
what would make it say something instead of listing prices.

---

## Blocker (read before scoping)

> **Status 2026-12-22: partially resolved.** A curated product-type default source shipped
> (PR #153, migration `20261120000000_sealed_retail_price_defaults.sql`; see "MSRP source
> decision" below). Prod coverage: **380 of 2,721 sealed products (14.0%)**, i.e. 348
> type defaults + 32 hand-entered. That's enough for the badge (AC #2 null-safe) but well
> under AC #4's 80% bar for the leaderboard. An operator edit surface to raise coverage is built (2026-12-22,
> "Sealed MSRPs" on /admin, migration `20261122000000`, on prod). The badge
> is built (2026-12-22, `msrpComparison.ts`); the leaderboard is not. The original analysis is kept below for the paper trail.

`pokemon_card_images.retail_price_cents` exists and is **hand-populated with no ingest
source**. As of 2026-07-25 it is set on **32 rows out of a ~32,500-row catalog** — enough to
render a demo, nowhere near enough to ship a feature. The column is currently displayed
only as a raw meta row on `CardDetailPage.tsx`.

**This story is a data-sourcing problem wearing a UI story's clothes.** Do not start on
the leaderboard or the tiles; start by answering how MSRP gets populated and stays
populated. Options, roughly ascending in effort:

1. **Manual backfill of the sealed catalog only.** Sealed SKUs are a few thousand rows, not
   ~32,500, and MSRP is nearly static per product. A one-time CSV backfill plus a small
   operator edit surface may be genuinely sufficient — MSRP does not drift like market
   price does. **Most likely the right answer; cost it first.**
2. **Scrape/import a retail source** (Pokémon Center, major retailer listings). Ongoing
   maintenance, ToS questions, and a new ingest path to own.
3. **Infer a floor from earliest observed market price.** Cheap but wrong in the exact
   cases that matter — a product that spiked immediately never shows its real MSRP, so
   every ROI would be understated on the most interesting products.

Do not ship the feature against sparse coverage: a leaderboard where most sealed products
show "—" reads as broken data, not as missing data.

### MSRP source decision (operator, 2026-12-10 / 2026-12-22)

- **Chosen: a variant of option 1.** Instead of a per-product CSV, there's a curated
  **product-type × era default** table (`sealed_retail_price_default`) plus per-product
  overrides (`sealed_retail_price_override`), applied by
  `refresh_sealed_retail_price_defaults()` (pg_cron 01:55 + 07:55 UTC).
  `retail_price_source` records provenance: `manual` > `override` > `feed:<name>` >
  `type_default`.
- **Option 2 rejected for Pokémon Center.** Incapsula blocks every request, including the
  sitemap, even from a residential IP with a browser UA, and `robots.txt` disallows
  `/prices` and `/items`. pokemon.com is behind the same wall. Retailer research found no
  ToS-safe true-MSRP feed. Best Buy's Products API (`regularPrice`) is the one candidate,
  deferred by
  the operator (2026-12-22). Its terms cap storing content at 72 hours, so at most it could
  be a cross-check, not a stored feed.
- **Option 3 not pursued**, for the reason above.
- **The classifier is deliberately narrow.** Cases, most displays, sets of N, store exclusives,
  collections, tins, decks, vintage (pre-2020) and promo packs get no default. The
  remaining coverage gap is mostly those. Build & Battle, booster bundle and 3-pack blister
  displays are priced as unit default × N by `20261121000000` (on prod 2026-12-22, 23 products; coverage now 403 of 2,721, 14.8%).
- Seed values were approved by the operator on 2026-12-22, e.g. SV/ME pack $4.49, ETB
  $49.99, Pokémon Center ETB $59.99, booster bundle $26.94, booster box $161.64, Build &
  Battle Box $21.99.

---

## Existing Repo Assets

| Asset | Reuse |
|-------|-------|
| `pokemon_card_images.retail_price_cents` | Exists; written by the type-default refresh and the /admin Sealed MSRPs panel |
| `pokemon_sealed_products_browse` | Sealed catalog view backing the sealed dashboard mode |
| Sealed dashboard grid + filters (`PokemonDashboard.tsx`, `20260821000000`) | Tiles and series/set dropdowns to hang ROI on |
| `tcgplayer_price_snapshots` / `card_price_history` | Price-since-release history for the sealed trend line |
| `CardPricingPanel.tsx` | Shared price surface if ROI belongs on the detail page too |

---

## Scope

**In:** ROI badge (% and $ over MSRP) on sealed tiles and the sealed card detail page; a
leaderboard tab ranking sealed products by appreciation; null-safe rendering when MSRP is
unknown; whatever MSRP population path Blocker option 1–3 resolves to, including an
operator edit surface if manual.

**Out:** Per-user cost-basis ROI (that is already the collection's P&L, POST-10); graded
sealed; predicting future appreciation; non-Pokémon sealed.

---

## Acceptance Criteria

1. Given a sealed product with a known MSRP and a current market price, the tile shows
   both the percentage and dollar change since retail, signed and color-coded.
2. Given a sealed product with no MSRP, the tile renders normally with no ROI element —
   never a "0%", a "—" placeholder in a prominent slot, or a broken layout.
3. The leaderboard ranks only products with known MSRP and states its coverage explicitly
   (e.g. "ranking 412 sealed products with known retail pricing").
4. MSRP coverage of sealed products **released from Sword & Shield onward (2020-02-07+) is
   ≥80% before the leaderboard ships**, and the leaderboard ranks only those products;
   below that, the badge may ship alone.
   *(Operator decision 2026-12-22. The original rule counted the whole catalog, where pricing
   every SWSH+ product still reaches only ~40%: pre-SWSH and undated products are 60% of it.
   At the decision: 402 of 1,086 = 37%; 80% needs about 467 more.)*
5. ROI math is a pure, unit-tested function — not inline JSX arithmetic.

---

## Business Rules

1. MSRP is a **static historical fact**, not a price feed: it must never be overwritten by
   any market-price ingest path, and no automated writer may touch
   `retail_price_cents` without an explicit decision recorded here.
   **Recorded decision (2026-12-22):** the one approved automated writer is
   `refresh_sealed_retail_price_defaults()` (curated type defaults + overrides, see
   "MSRP source decision"). It never overwrites a `manual` value: a trigger tags any
   untagged edit `manual`. Any future feed (e.g. `feed:bestbuy`) needs its own decision
   recorded here.
2. ROI is informational, not advice — same disclaimer posture as the rest of the app.
3. ~~Sealed products remain excluded from all sold-comp queueing~~. *Stale since
   2026-07-25:* sealed IS sold-queued (`20260923010000`, invariant #5), and
   `retail_price_cents` is the sold-guard fallback baseline for sealed without a TCG price
   (`sealedSoldBaselineCents()`). This story itself still adds no new sold-comp dependency.
4. If MSRP is operator-editable, the surface is operator-gated per invariant #8.

---

## Technical Notes

- Feature itself needs **no new table** — one column, already present.
- Current market price for sealed comes from the TCGplayer path. Sealed sold comps exist
  but coverage is young and often `browse_estimate`, so ROI is TCG-vs-MSRP and the copy
  should say so plainly.
- **Type-default MSRPs are estimates.** Render `retail_price_source = 'type_default'`
  distinctly (e.g. "≈ typical MSRP") wherever ROI or MSRP is shown.
- A manual backfill should land as a migration (data migration + a `comment on column`
  recording provenance and as-of date), not a one-off script run against prod.
- Put the ROI math next to the other pure price helpers so it is Vitest-testable, e.g.
  alongside `priceFormat.ts` / `gradingRoi.ts`.

---

## Questions & Follow-ups

1. ~~Which MSRP source (Blocker options 1–3)?~~ **Answered 2026-12-22:** curated type defaults
   + overrides (see "MSRP source decision"). Operator edit surface built
   2026-12-22 (/admin "Sealed MSRPs"); entering the data to reach AC #4's 80% is still open.
2. MSRP per region — US-only, or does a non-US baseline ever apply?
3. Does ROI use current market price only, or a 30-day average to damp spikes?
4. Should the leaderboard live as a sealed-dashboard tab or its own route?

---

## Definition of Done

- [x] MSRP source decided, and coverage measured and recorded here (2026-12-22: 380 / 2,721 = 14.0%)
- [x] Operator edit surface, operator-gated (business rule 4): /admin "Sealed MSRPs", `20261122000000` (on prod 2026-12-22)
- [x] Pure ROI helper + Vitest cases (incl. null MSRP, zero/negative change)
- [x] Sealed tile + detail badge, null-safe
- [ ] Leaderboard (only if AC #4 coverage is met)
- [ ] `CLAUDE.md` + `docs/DATABASE.md` updated in the same change (invariant #7)

---

## Time: 3–5d for the feature; raising coverage to 80% is now data entry on /admin, still unestimated
