# POST-22 — Sealed ROI vs. MSRP

| Field | Value |
|-------|-------|
| **Story ID** | POST-22 |
| **Priority** | Post-MVP #22 |
| **Estimate** | **S — 3–5 days** (once unblocked; see Blocker) |
| **Difficulty** | 3.0 / 10 for the feature, **7.0 / 10 for the data sourcing it depends on** |
| **Depends on** | **BLOCKED** — needs an MSRP data source (see Blocker) |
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

---

## Existing Repo Assets

| Asset | Reuse |
|-------|-------|
| `pokemon_card_images.retail_price_cents` | The column already exists — nullable, no writer |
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
4. MSRP coverage across the sealed catalog is **≥80% before the leaderboard ships**;
   below that, the badge may ship alone.
5. ROI math is a pure, unit-tested function — not inline JSX arithmetic.

---

## Business Rules

1. MSRP is a **static historical fact**, not a price feed: it must never be overwritten by
   any market-price ingest path, and no automated writer may touch
   `retail_price_cents` without an explicit decision recorded here.
2. ROI is informational, not advice — same disclaimer posture as the rest of the app.
3. Sealed products remain excluded from all sold-comp queueing (invariant #5); this story
   adds no sold-comp dependency and must not reintroduce one.
4. If MSRP is operator-editable, the surface is operator-gated per invariant #8.

---

## Technical Notes

- Feature itself needs **no new table** — one column, already present.
- Current market price for sealed comes from the TCGplayer path; sealed has no sold comps
  by design, so ROI is TCG-vs-MSRP and the copy should say so plainly.
- A manual backfill should land as a migration (data migration + a `comment on column`
  recording provenance and as-of date), not a one-off script run against prod.
- Put the ROI math next to the other pure price helpers so it is Vitest-testable, e.g.
  alongside `priceFormat.ts` / `gradingRoi.ts`.

---

## Questions & Follow-ups

1. Which MSRP source (Blocker options 1–3)? **Cost option 1 before considering the others.**
2. MSRP per region — US-only, or does a non-US baseline ever apply?
3. Does ROI use current market price only, or a 30-day average to damp spikes?
4. Should the leaderboard live as a sealed-dashboard tab or its own route?

---

## Definition of Done

- [ ] MSRP source decided, and coverage measured and recorded here
- [ ] Pure ROI helper + Vitest cases (incl. null MSRP, zero/negative change)
- [ ] Sealed tile + detail badge, null-safe
- [ ] Leaderboard (only if AC #4 coverage is met)
- [ ] `CLAUDE.md` + `docs/DATABASE.md` updated in the same change (invariant #7)

---

## Time: 3–5d for the feature; MSRP sourcing is the real cost and is unestimated until Q1 is answered
