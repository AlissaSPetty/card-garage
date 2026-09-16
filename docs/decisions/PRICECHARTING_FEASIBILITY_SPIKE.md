# PriceCharting as a second real-sold source — feasibility spike

**Status: SHIPPED (2026-09-09) — code merged, migrations applied to prod, `PRICECHARTING_API_KEY`
secret set in Vault. Open follow-on CLOSED (2026-09-09, `20261051000000`): PriceCharting is now
exempt from the `sold_comp_ratio_ok()` gate in `market_deal_finder` — vintage comps whose ungraded
value sits below the TCGplayer-anchored [0.25, 4.0] band (e.g. Shining Charizard raw $1,368 vs TCG
$6,166 = 0.22×) now surface in `/deals`. Read-time dim flag unchanged.** This file is the evidence
trail for *why* the source was bought; the live reference is the **PriceCharting row in `CLAUDE.md`
"Where to Start"** and **`docs/DATA_FLOWS.md` §2** — CLAUDE.md wins on any disagreement.
**Date:** 2026-08-30 (spike) / 2026-09-09 (built + shipped) · **Owner:** card-garage lead session ·
**Recommendation at the time:** GO — accepted.

**What shipped vs. what this doc guessed.** Three of §6's guesses were settled by the build and this doc
still states the guess; trust the built behaviour:
1. **Graded is impossible at our tier.** §4 sketched a graded ladder mapped onto PriceCharting's
   video-game field names. A live API test on 2026-09-09 confirmed the Premium ($6/mo) tier returns
   **NO graded fields at all** — `loose-price` (ungraded, integer pennies) is the ONLY relevant field.
   The integration is entirely ungraded; do not build a graded path from §4's ladder.
2. **The trust-model call (§7.2) was answered YES.** `'pricecharting'` is a real sold source in both SQL
   `is_real_sold_source()` and TS `REAL_SOLD_SOURCES`, eligible for deals and sold-threshold alerts, with
   its own "PriceCharting" badge.
3. **"No sample size" became a NULLABLE COLUMN, not a flag.** §6 said "sample null / a dedicated flag";
   the build made `market_sold_comps.sample_size` genuinely nullable, because `0` already means
   *verified empty* everywhere in this codebase and `1` would fabricate a sale. See the CLAUDE.md row.

Read `CLAUDE.md` first; this assumes the sold-comp subsystem
(`docs/DATA_FLOWS.md` §2, `market_sold_comps_ingest_card.ts`, the finish tri-sync, invariants #1/#2/#9).

---

## 1. Why — the structural real-sold floor

Every recent data-trust fix bumped the same wall: real-sold **supply** is the binding constraint, not query
quality or throughput. Measured facts:

- **34% of priced singles** have an eBay sold comp vs **99.4%** with a TCGplayer market price. PPT
  (PokemonPriceTracker) is our ONLY real-sold vendor and structurally misses vintage / promo / graded /
  oversized cards. eBay's Finding API is dead; disappearance inference was deleted (`20260928000000`, measured
  149/150 wrong).
- **The 388-qualifier re-enqueue (2026-08-29):** after fixing the eBay-search query, 388 high-value cards were
  re-processed → only **12 gained a real sold comp, 50 asking, 326 stayed empty**. The query was never the
  bottleneck.
- **The 24-card clean-name enqueue (2026-08-30):** 24 uncomped ≥$50 singles force-enqueued, fully processed
  (0 errors) → **0 real-sold, 2 asking, 22 verified-empty**. Even the modern Prize Pack V/VMAX that were
  *expected* to hit PPT returned nothing usable. The hardest evidence yet that more enqueuing cannot
  manufacture data PPT/eBay don't have.

The only lever that RAISES the real-sold ceiling is a second sold source. This whole line of work stalls
until we add one.

## 2. Vendor comparison (grounded 2026-08-30)

| Vendor | Real sold data? | Buildable now? | Verdict |
|---|---|---|---|
| **eBay Marketplace Insights** | Yes — recent eBay sold, the clean fix | **No** — external eBay approval, long lead | Stays POST_LAUNCH_TODO #2 (`marketplace_insights` source already stubbed in `soldCompSource.ts`). Can't be *started*. |
| **130point** | Yes — 15M+ sold incl. best-offer, multi-marketplace | **No** — no clean licensable API (eBay locked sold-data API access to approved business use); integration = fragile/ToS-risky scraping | Rejected as a build target. |
| **PriceCharting** | Sold-DERIVED aggregate prices (not a comp feed) | **Yes** — legit paid REST API | **The viable option. This doc.** |

## 3. Coverage — strong fit for exactly our gap

Our high-value uncomped tail (top-40 by TCG price, pulled from prod 2026-08-30) is PriceCharting's wheelhouse —
it is a vintage-focused aggregator of eBay-sold + auction-house data. Categories in the tail:

- **Vintage chase cards** (often already graded-covered, raw-uncomped): Shining Charizard/Tyranitar/Celebi
  (Neo Destiny), Base Set Shadowless (Ninetales, Gyarados, Magneton, Pikachu Red Cheeks), Skyridge crystals
  (Alakazam H1, Starmie H28, Vaporeon H31), Fossil, Kids WB, Charizard Star.
- **Jumbo / box-toppers**: Charizard 9/12, Ho-oh 11/12 (PriceCharting has a Jumbo category).
- **Professor Program / modern reward promos**: Bianca's Devotion, Judge.
- **Staff / Worlds / prerelease promos** (the hardest, thinnest markets): Champions Festival Worlds, `[Staff]`,
  prerelease — PriceCharting tracks many but not all.
- **Error / exclusive one-offs**: Charizard Black Dot Error, Library Exclusives, Games Expo — partial coverage.

**Live spot-check — Shining Charizard (Neo Destiny):** present with a full ladder —
Ungraded $1,368.25 · Grade 7 $2,938 · Grade 8 $3,921 · Grade 9 $5,342 · Grade 9.5 $5,876 · **PSA 10 $21,350**.
Its ungraded value ($1,368) diverges sharply from our TCGplayer price ($6,166), i.e. it carries genuinely
different, plausibly-more-accurate raw-market signal — NOT a TCG mirror. (This divergence drives design §6.)

### 3a. Head-to-head — PriceCharting coverage vs the cards PPT leaves EMPTY (2026-08-30)

Ran a deliberately hard sample of our uncomped tail (cards the worker's PPT leg processed and returned NOTHING
for) against PriceCharting's public pages. Result — **~10 of 12 covered with real ungraded values, including
every category PPT structurally misses:**

| Card (PPT-empty) | Category | PriceCharting ungraded |
|---|---|---|
| Shining Charizard (Neo Destiny) | vintage chase | ✓ (full ladder) |
| Dragonite [National Championships Staff] #2 | championship staff | ✓ |
| Raichu [Prerelease Staff] 27/99 | prerelease staff | $950 |
| Victini [Prerelease Staff] 43/101 | prerelease staff | $428 |
| Charizard (Black Dot Error) Base Set | error | $1,194 |
| Pikachu (Red Cheeks) Shadowless | vintage | ✓ |
| Alakazam #H1 (Skyridge) | crystal | $497 |
| Judge [Professor Program] | reward promo | $115 |
| Ditto (Squirtle) Games Expo 2007 | event exclusive | $48 |
| Champions Festival #SM78 (Worlds 2017) | Worlds promo | $275 |
| Charizard / Ho-oh Box Toppers | jumbo | inconclusive (query matched wrong card; jumbo IS a PC category) |
| Gengar (Library Exclusive) | obscure one-off | likely miss (no clean entry) |

**Conclusion: the second-vendor thesis holds.** PriceCharting covers the exact staff / prerelease / error /
championship / Worlds / Professor-Program / crystal / event-exclusive tail that PPT returns nothing for, with
real values. PriceCharting even carries dedicated *tagged* entries (`[Professor Program]`,
`[National Championships Staff]`, `[Prerelease Staff]`) — the granularity we need. Only truly obscure one-offs
(Library Exclusive) fall through.

Two caveats on the evidence: (1) this compared PriceCharting *coverage* against PPT's *empty result* — not an
independent proof PPT has literally zero for each card, though the 388/24 measurements (PPT leg ran, produced
nothing) are strong circumstantial evidence, and PriceCharting's auction-house/vintage depth is additive
regardless. (2) The tagged-name formatting differs from ours (`(National Championships) [Staff]` vs
`[National Championships Staff]`), confirming the catalog→PC-id mapping needs a resolve-and-verify step (§6).

## 4. API contract (confirmed from the live docs page, 2026-08-30)

- **Endpoints** (base `https://www.pricecharting.com`):
  - `GET /api/product?t=<token>&id=<id>` — one product; JSON keys == CSV column names.
  - `GET /api/products?t=<token>&q=<query>` — full-text name(+console) search, returns up to 20 best matches.
    This is how we resolve our catalog → a PriceCharting product id.
- **Auth:** a unique **40-character token** passed as the `t` query param (from the Subscription page's
  "API/Download" button). Keep it private → **Supabase Vault**, read via the existing secret pattern.
- **Prices are integer pennies** (e.g. `"cib-price": 42995` = $429.95) — **matches our `_cents` convention
  exactly**, no unit conversion.
- **Fields for a card:** `id`, `product-name`, `console-name`, `release-date`, plus the price ladder mapped onto
  PriceCharting's video-game field names:
  - `loose-price` = **ungraded / raw**
  - graded ladder: grade 7/7.5, 8, 9, 9.5 (`box-only-price` = graded 9.5 for cards), and the top slabs
    `psa-10`-equivalent / `bgs-10-price` / CGC 10. (Confirm the exact card-mapped key for each grade against a
    real response during the build — the docs describe them via cross-domain field names.)
- **Rate limit:** **1 call / second** (~86,400/day headroom — far above our need). CSV: 1 / 10 min, regenerated
  every 24 h, **Legendary-tier only**.
- **Hard limitation:** the API returns **current aggregate values only** — **no sample size, no sale count, no
  recency / last-sold date, no historic prices or sales.** This shapes the trust model (§6) and is the single
  most important constraint.

## 5. Cost

**$6 / month** — the Premium ("API Access") tier. That tier explicitly includes "API Access to Price Data".
**Legendary ($49/mo) is NOT required** — it only adds bulk CSV export, which we don't need (per-product API
calls at 1/sec cover our volume). So the recurring cost of this integration is **$6/mo**.

## 6. Design sketch (for the build)

- **New source:** `source = 'pricecharting'` written by the sold-comp worker's fallback chain in
  `_shared/listing/market_sold_comps_ingest_card.ts` — a new leg, placed AFTER PPT (PPT stays the primary
  real-sold source; PriceCharting fills the tail PPT misses). Invariant #1 holds: the queue worker stays the
  sole writer of `market_sold_comps`.
- **Catalog → PriceCharting id mapping:** a curated/resolved table `pokemon_card_pricecharting_id`
  (`pokemon_card_image_id` → `pricecharting_id`, nullable to record "searched, no match"), populated by a
  resolve-once `/api/products?q=<name + set>` call, then fetched by `/api/product?id=`. **Do not re-search every
  run** (rate + match-stability). Mirrors the `pokemon_card_price_override` / `set_release_date_override`
  table-driven-curation idiom (invariant #5: curation lives in a table, never per-writer ingest logic).
  Name-matching accuracy on obscure promos needs a verification pass (log low-confidence matches for review).
- **Trust model — its OWN tier.** It is a **sold-derived aggregate, not a sampled comp**: stronger than a
  `browse_estimate` asking value, weaker than a sampled PPT/observed comp. Therefore:
  - Do NOT fabricate a `sample_size` (no count exists) — represent it honestly (e.g. sample null / a dedicated
    flag), and give it a distinct **"PriceCharting"** badge in the honesty layer (`soldCompSource.ts`
    `soldSourceMeta` / the badge map), never folded into "eBay sold".
  - Likely **include in `is_real_sold_source()`** (it IS transaction-derived, unlike asking) — but that is an
    explicit operator call (§7), and doing so means keeping the SQL `is_real_sold_source()` and the TS
    `REAL_SOLD_SOURCES` / `isRealSoldSource()` in sync (standing sync obligation).
- **Plausibility-guard subtlety (IMPORTANT, do not miss).** PriceCharting values diverge 4–20× from our TCG
  baseline on vintage cards (Shining Charizard raw: PC $1,368 vs TCG $6,166). The current write guard
  (`ppt_sold_guard.ts`, the 4×/8× TCG-anchored band) would **wrongly reject** these as outliers. PriceCharting
  must be treated as a **trusted baseline source that bypasses (or re-anchors) the TCG-ratio guard**, not run
  through it. This is the core correctness design decision of the build — get it wrong and the integration
  silently rejects exactly the tail it exists to serve.
- **No historic/snapshot pollution:** the value is a current aggregate, so it feeds `market_sold_comps` and the
  read surfaces the same as any comp; it does NOT get forward-filled as invented history (cf. the observed
  cleanup precedents).
- **Budget/rate:** 1 call/sec is generous; gate the resolve+fetch behind a small budget counter like the
  existing PPT/Browse budgets, and only target cards PPT can't serve (the uncomped tail) to keep call volume
  low and the signal where it's needed.

## 7. Open operator decisions (before the paid build)

1. **Green-light the $6/mo subscription** (+ obtain the API token → Vault).
2. **Does a sold-DERIVED aggregate count as "real sold" in our honesty model?** Recommendation: **yes**, with
   its own "PriceCharting" badge and trust tier (it's transaction-derived, materially better than asking) — but
   it's a trust-model call, so operator confirms. If yes, `is_real_sold_source()` gains `pricecharting` (SQL ↔
   TS sync) and it becomes eligible for deals/alerts; if no, it's display-only like `browse_estimate` but
   badged as sold-derived.
3. **Scope of the first build:** tail-only (cards PPT can't serve — highest ROI, lowest cost) vs broader. Recommend tail-only first, measure, then widen.

## 8. Build scope (once green-lit) — ALL BUILT 2026-09-09 EXCEPT #6's coverage measurement

1. Vault secret + a `pokemon-price-charting.ts` shared client (`/api/products` search + `/api/product` fetch,
   pinned, pennies passthrough).
2. `pokemon_card_pricecharting_id` mapping table + a resolve step (operator/cron), with low-confidence-match
   logging for a verification pass.
3. New `pricecharting` fallback leg in `market_sold_comps_ingest_card.ts` with the guard exemption (§6).
4. `soldCompSource.ts` badge + trust tier; `is_real_sold_source()` SQL↔TS if operator says "counts as real".
5. Budget counter; target the uncomped tail first.
6. Tests: shared-client unit (pennies, search→id, field mapping), guard-exemption unit, a DB-backed integration
   for the new source RLS/read, and a measured coverage pass on the real tail (how many of the 326+22 gain a
   value, and how close to reality).
7. Docs: CLAUDE.md sold-comps + source rows, `docs/DATA_FLOWS.md` §2, this file → moved to `docs/decisions/`.

### §8.6 Live Prod Measurements — 2026-09-16

Measured via read-only prod queries on 2026-09-16. This closes §8 item 6's outstanding
"measured coverage pass on the real tail" — the one build-scope item this doc has carried as
unmeasured since 2026-09-09.

### Landing numbers
- Total PriceCharting comps written: **4,111** (`select count(*) from market_sold_comps where source = 'pricecharting'`)
- Cards rescued (no other real-sold source): **4,110** of 4,111 have no PPT/observed/legacy comp — PC is the sole real-sold source for them
- Median PC/TCG ratio: **1.16×** (PC value is 16% above TCGplayer market on the median mapped card)

### Tail analysis (ratio outliers)
- >4× TCG: **253 comps** (9.9% of all PC comps)
- >8× TCG: **165 comps** (6.4%)
- <0.25× TCG: **244 comps** (9.5%) — vintage ungraded sitting below graded-heavy TCGplayer demand; this is the tail the ratio-gate exemption was created for

### Live deal exposure
- PC-backed deal rows on /deals: **486**
- Of those, >4× TCG comp: **66** (13.6%) — fake deals visible to logged-out users; fix in data-fix-phase1-pricecharting workstream (market_deal_finder migration)

### Catalog coverage
- PriceCharting mapping table rows: **3,847** confirmed-mapped
- console_name_mismatch=true: **3,188 of 3,847 (82.9%)** — almost entirely era-prefix noise ("SV08: Surging Sparks" vs "Pokemon Surging Sparks"); fix in Phase 1a
- card_number_mismatch=true: measured separately

### Single-card coverage
- Singles with real-sold comp: **27.2%** (7,520 of 27,646 TCG-priced singles)
- Asking-only (browse_estimate): **14.8%** (4,091)
- No comp at all: **57.9%** (16,009) — these are the primary beneficiaries of PC landing

### Sealed coverage
- Sealed products with any comp: **80%** (2,038 of 2,561)
- PC-backed sealed: **51%** of sealed with a comp

## 9. Sources

- PriceCharting API documentation — https://www.pricecharting.com/api-documentation
- PriceCharting Premium (tiers/pricing) — https://www.pricecharting.com/pricecharting-pro
- PriceCharting FAQ — https://www.pricecharting.com/faq
- eBay sold-data API access change (why 130point/others lost access) —
  https://forums.collectors.com/discussion/1045021/ebay-killing-api-access-for-sales-history-on-10-15
- In-repo evidence: `AGENT_STATUS.md` (`uncomped-highvalue-query-fix`, `uncomped-highvalue-enqueue-backfill`),
  `docs/decisions/DISAPPEARANCE_DETECTION_REMOVAL.md`, `CLAUDE.md` sold-comps rows.
