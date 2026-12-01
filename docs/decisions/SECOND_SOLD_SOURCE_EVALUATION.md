# Second raw-sold-comp vendor — research + paperwork (Part 3 of `sold-source-corroboration`)

**Status: Research only. No account created, no application submitted, no paid API called.**
All findings below come from free public docs/pricing/terms pages and prod read-only SELECTs
(`supabase db query --linked --project-ref hfkjjzgueqljzosatjhd`, run 2026-12-01). The operator
decides whether to act on §1's draft application or §3's recommendation; nothing here is a
commitment. Re-measure before building — vendor pricing/terms and prod volumes drift (see
`PRICECHARTING_FEASIBILITY_SPIKE.md` for how fast that happens: PPT's API itself changed under us
on 2026-10-14).

Read `CLAUDE.md` first, then `docs/decisions/PRICECHARTING_FEASIBILITY_SPIKE.md` (current second
source, shipped) before this file. This file does **not** re-evaluate PriceCharting or PPT — PPT is
graded-only since 2026-10-14 (PR #117) and PriceCharting is our current/only raw-sold vendor; both
are excluded here as "the second source" by definition, per the handoff.

---

## 0. Why this matters (one line)

PriceCharting is now the **sole** third-party source of raw sold prices (12,868 comps vs
4,634 `browse_estimate` vs 70 `observed`, measured 2026-12-01). Nothing catches PriceCharting being
wrong. This doc surveys what would actually reduce that single-vendor risk, and at what cost.

## 0a. Prod numbers used below (measured 2026-12-01, read-only)

- Sold comps by source: `pricecharting` 12,868 · `browse_estimate` 4,634 · `observed` 70 · (null,
  legacy/verified-empty) 9,790.
- Of 27,946 TCG-priced singles: **11,206 (40.1%) have a real sold comp** (PriceCharting/observed),
  **3,606 (12.9%) are asking-only** (`browse_estimate`), and **13,298 (47.6%) have none**. **Most
  of that 13,298 is sub-99¢ cards `low_value_guard` deliberately never comps — it is NOT the real
  backlog.** Re-measured by price floor: only **1,073 are ≥$0.99** and **852 are ≥$5**. That ~1,073
  is the actual uncomped target, not 13k — see the corrected §3 sizing.
- Of the 3,606 asking-only (`browse_estimate`) singles, **2,842 are ≥$0.99** — the second real
  target (a card a second vendor could upgrade from "asking price" to "real sold").
- Part 1 of this workstream (TCG-agreement corroboration) measured roughly **786 PriceCharting
  comps as uncorroborated** against the TCG baseline, concentrated at $5–500 and mostly attributable
  to wrong-variant/printing matches rather than genuine price divergence — the third real target
  (a corroborating second opinion precisely where PriceCharting is weakest).
- **Combined one-time backlog a second vendor would actually need to clear: ~1,073 + 2,842 + 786 ≈
  4,700 cards**, not the full 13,298/27,946 headline gap. This is a one-time catch-up volume, with
  a much smaller steady-state trickle afterward (new releases + price moves) — see §3.
- Sold-rotation throughput (`market_sold_comps.last_checked_at`, last 10 full days,
  2026-11-21–2026-11-30): 261 / 694 / 900 / 682 / 201 / 144 / 932 / 2,406 / 2,953 / 3,041 cards/day.
  Noisy — average ≈1,220/day, but the most recent 4 days ran 900–3,041/day (likely a backlog sweep
  in progress). **Use 1,500–3,000 cards/day as the working range for the worker's total daily
  throughput; a second vendor would NOT need to cover all of it** (see §3 — like PriceCharting's
  build, it should target the uncomped tail, not every queue item).
- `market_sold_finish_queue` currently holds 2,019 pending rows (a snapshot, not a daily rate).

---

## 1. eBay Marketplace Insights API

**Sources (accessed 2026-12-01):**
- Overview: https://developer.ebay.com/api-docs/buy/marketplace-insights/overview.html
- Methods reference: https://developer.ebay.com/api-docs/buy/marketplace-insights/resources/item_sales/methods/search
- Research APIs / access path: https://developer.ebay.com/develop/buying-apps/research-apis
- API call limits: https://developer.ebay.com/develop/get-started/api-call-limits
- License agreement: https://developer.ebay.com/join/api-license-agreement (and the PDF mirror
  `api_license_2017-05-25_Final.pdf` found via search — see verification note below)
- Prior in-repo note: `docs/POST_LAUNCH_TODO.md` item #2 (already flagged this as the structural
  fix, already notes the `marketplace_insights` source is stubbed in `soldCompSource.ts`)

**Verification note:** `developer.ebay.com` pages return a sign-in shell (403/404, or a JS app
shell with no content) to an unauthenticated fetch — they would not render for this research
without a developer login. Everything below is reconstructed from Google-indexed snippets of the
same pages (via web search) plus a GitHub-hosted OpenAPI mirror
(`github.com/brandon14/ebay-sdk-php`, `api-specs/buy_marketplace_insights_v1_beta_oas3.yaml`) that
rendered in full. Treat field names as high-confidence (they come from the actual OAS3 spec); treat
the access-process prose as medium-confidence (search-snippet paraphrase of eBay's own wording,
not a verbatim read of the live page).

### 1a. Access requirements

- **Limited Release**: Marketplace Insights is explicitly gated — not available via self-serve
  "Production Ready" approval like Browse. eBay's own docs describe it as approved "only for
  select developers," reviewed case-by-case.
- **How to apply**: through the eBay Developer Program account → a business-use-case / access
  request submitted via the developer portal's support/ticket flow (search results describe an
  "Application Growth Check" request reviewed by eBay Developer Support, who then "guide you
  through the necessary steps"). There is no published SLA; community-forum threads (e.g.
  `community.ebay.com/.../Marketplace-Insights-API-access/m-p/34846779`,
  `.../Marketplace-Insights-API-scope-request-issue/m-p/34730013`) describe the ticket portal
  itself being unreliable and approvals as hard to obtain for non-partner developers. Treat this as
  a **long-lead, uncertain-outcome** application, consistent with `POST_LAUNCH_TODO.md`'s existing
  framing.
- **Prerequisite**: an existing Buy API integration in good standing is a reasonable precondition
  to cite in the application — we already have one (`buy.browse`, used for BIN comps and the
  qty-delta poll).

### 1b. What it returns

Per the OpenAPI spec (`item_sales` → `search` method), the `ItemSales` search method returns, per
matching **item/listing** (not a flat list of every individual transaction):

- `title` (seller-created, ≤80 chars), `lastSoldPrice` (converted amount), `lastSoldDate`
  (bounded to the **last 90 days**), `condition` / `conditionId`, `totalSoldQuantity`,
  `seller.username` / `feedbackScore` / `feedbackPercentage`, `categories`, `buyingOptions`
  (`FIXED_PRICE` / `AUCTION`), `bidCount` (auction only), `itemLocation` (postal code + country),
  `epid`, `itemId`, images.
- **No item-specifics/aspect container** (no `localizedAspects`) and no finish/grade breakdown in
  the schema beyond the generic `condition` text + `conditionId` enum — same shallow condition
  granularity problem PriceCharting has (NM vs raw-anything), not better.
- Request shape: `q` (keyword, comma=AND / space=OR), up to 4 `category_ids`, optional `gtin` /
  `epid`, a `filter` param for price/condition/buyingOptions/location, `limit` (1–200, default 50),
  `offset` (0–10,000).
- **This is "last sold price/date per matching listing," not a full sold-transaction ledger** —
  closer in shape to Browse's `lastSoldPrice` filter than to a per-sale comp feed. That matters for
  our use case: it would give us one fresh data point per matching active-or-recently-sold listing,
  which is a different (thinner) signal than PriceCharting's aggregate or a true per-sale list.

### 1c. Rate limits

- Search snippets consistently cite the **standard Buy API default of 5,000 calls/24h** per app
  (the same bucket Browse already shares — see `docs/DATA_FLOWS.md` §3 / handoff context: Browse
  was ~1,340/day on 2026-09-28, since grown by the `/deals` crawl cadence change). A granted MI
  scope would most likely run against the **same 5,000/day pool** as Browse, not a separate budget
  — unconfirmed without an approved app to test against, but this is eBay's documented default
  posture for Buy APIs. Confirm during the application process whether MI gets a distinct quota.

### 1d. Commercial-use / display / caching terms

From the eBay API License Agreement (search-snippet reconstruction — the live page returned a
sign-in wall, see verification note):
- eBay grants "a non-exclusive, non-transferable, non-sublicensable license to use the Developer
  Tools... solely for the purpose of facilitating your own or Your Users' use of eBay Services,"
  with a sublicense to **display** eBay Content to end users through your own app/website.
- **Display isolation**: eBay Content in a public display "may not be co-mingled or combined with
  non-eBay Content" and must be "visually isolated from third-party listings or other non-eBay
  information" — i.e. an MI-derived sold price would need its own clearly-labeled badge, not a
  blended "market price," which is already how `soldCompSource.ts` treats every source.
  (`docs/decisions/PRICECHARTING_FEASIBILITY_SPIKE.md` §6 made the same call for PriceCharting.)
  **This did not block PriceCharting** because PriceCharting data is *ours* once fetched (their own
  terms govern caching, not eBay's) — eBay's isolation clause only binds data sourced *directly*
  from an eBay API, so this constraint applies to MI/Browse content specifically.
- **Caching**: older eBay API guidance (Finding-API era, still echoed in community threads) said
  "you are not allowed to store the data" from certain calls and must delete "intermediate copies...
  when they are no longer required for the purpose for which they were created" — i.e. **caching
  terms are call-specific and have moved over time** (the 2018 license update changed posture; see
  `developer.ebay.com/updates/blog/2018_license_update`). **This is the single most important thing
  to get written confirmation on during the MI application** — if MI prohibits persisting sold data
  beyond a short TTL, the integration shape changes from "write to `market_sold_comps`" (durable) to
  "live-only read, never stored," which conflicts with the whole sold-comp model. Do not assume
  Browse's current caching posture (we persist `market_rss_cards` from it today) carries over to MI
  without checking — MI is a different, more sensitive data class (completed-sale history, not
  active listings) and the "may not use for market research purposes" language that still appears
  in search snippets for a related legacy call is exactly our use case. **Flag this to the operator
  explicitly in the application thread, don't infer an answer.**
- **No AI/gen-AI ingestion** (added under the 2025 license revisions, per
  `ecommercebytes.com/2025/07/18/ebay-restricts-developers-from-using-its-data-to-train-ai`) — not
  relevant to us (we don't train models on this data), but worth knowing it's a current clause.

### 1e. Draft application / business-use-case text

For the operator to paste into the eBay Developer Program access-request flow (fill in bracketed
placeholders; nothing here overclaims traffic/revenue):

> **Business use case: eBay Marketplace Insights API — Pokémon TCG market-intelligence platform**
>
> We operate [Card Garage / product name], a market-intelligence platform for Pokémon Trading Card
> Game sellers and collectors, covering a catalog of ~32,500 individual card and sealed-product
> listings sourced from TCGplayer's public pricing feed. The product surfaces, per card: TCGplayer
> market price, real eBay sold-comparable prices, and active eBay Buy-It-Now listings — giving
> sellers a single view of "what is this actually worth" and "what's actively for sale," and giving
> collectors transparency into collectible value.
>
> We are an existing eBay Buy API integration in good standing: we use the **Browse API**
> (`buy.browse` scope) today for (a) active BIN comps surfaced on each card's detail page, cooldown-
> and rate-limited per user, and (b) a periodic `getItem` quantity-delta poll that derives our own
> first-party observed-sale signal. We do not scrape eBay; all access is through eBay's own REST
> APIs under our existing API License Agreement.
>
> **Why we are requesting Marketplace Insights access:** our current real-sold-price pipeline relies
> on a single third-party aggregator (PriceCharting) for raw/ungraded sold-price data, after eBay's
> Finding API (our prior sold-data source) was retired and PokemonPriceTracker's API removed raw
> eBay sales coverage in October 2026. Marketplace Insights would let us source completed-sale data
> for ungraded Pokémon cards directly from eBay, reducing dependence on a single third-party vendor
> and improving the accuracy of the "real sold" signal we show our users (today **73.8%** of our priced
> catalog at $0.99 and above has a real sold comp; the remainder is asking-price-derived or has no
> price-history signal at all — sub-$0.99 cards are intentionally excluded from our pricing as too
> low-value to be worth comping).
>
> **How the data would be used and displayed:** Marketplace Insights sold-price data would appear on
> a card's detail page as a clearly labeled, source-attributed "eBay sold" data point, visually
> separate from our other price sources (TCGplayer market price, PriceCharting-derived aggregate,
> and active BIN listings) — never blended into a single undifferentiated number. We would persist
> the returned sold price/date to our own database (to drive price-history charts and threshold-based
> alerts) subject to whatever caching/retention terms eBay specifies for this API; we are requesting
> clarity on retention limits as part of this application and will build to match them.
>
> **Planned eBay Partner Network usage:** our card detail pages already plan to carry "View on
> eBay →" affiliate links (EPN) next to active listings, so eBay sold-comp accuracy directly
> supports traffic we intend to send back to eBay listings, not divert from them.
>
> **Scale (approximate, as of [DATE]):** [NUMBER] registered users, [NUMBER] monthly active
> visitors to card detail pages, [NUMBER] eBay Browse API calls/day today. We are requesting
> Marketplace Insights access at a volume comparable to our existing Browse usage — targeted lookups
> against specific cards in our catalog, not bulk/wildcard search, estimated at [NUMBER] calls/day
> against the standard 5,000/day Buy API quota (or a quota eBay specifies for this API).
>
> We're happy to provide additional detail — app ID, a staging build, or a walkthrough of the
> product — as part of the review process.

---

## 2. Alternatives with raw-card sold data (3 evaluated, 1 dead end, 1 noted-but-weaker)

**Hard constraint on this section**: per the task's rules, no signup/API key/account creation was
used. Several of these vendors only expose their actual response shape and live coverage behind an
account or key; where that's true, it's stated plainly below rather than guessed. **PokeTrace** is
the only one of the four whose public catalog pages render real card/price data to an
unauthenticated fetch — so it's the only one coverage-spot-checked end-to-end here.

### 2.0 Dead end: tcgapi.net

Searched because a web-search summary referenced a `/v1/comps` endpoint under this name. The live
site (`tcgapi.net`, owned by Amarok Studios LLC, checked 2026-12-01) is a placeholder — "We're
building something for this space. Check back soon." No product exists today. Not evaluated
further. (Distinct from **tcgapi.dev**, below, which is live.)

### 2.1 tcgapi.dev — named in the handoff

**Sources:** https://tcgapi.dev (homepage + public "Data Explorer"), terms page returned 404 on
direct fetch (checked 2026-12-01; could not locate a working terms/ToS URL for this vendor without
digging into account-gated docs — **commercial terms below are from the pricing page's own labels,
not a read ToS document**).

- **Coverage:** 59 TCGs, "482K+ cards tracked," including Pokémon. Has a public "Data Explorer"
  landing page, but it's a client-rendered SPA — search results load via in-browser JS fetch calls
  that this tool's static-HTML fetch cannot execute. **Could not verify coverage on our 20 sample
  cards without an API key** — stated plainly rather than guessed, per the task's instruction.
- **API shape:** per-printing (normal/holofoil) **and** per-condition (NM/LP/MP/HP/Damaged) —
  structurally the best-specified finish/condition granularity of the four vendors here. eBay sold
  data is described as "30-day median" pricing — **aggregates, not individual sale rows** (same
  limitation class as PriceCharting: a current/rolling number, no per-sale ledger).
  Raw (ungraded) coverage is on Pro/Business tiers alongside PSA/BGS/CGC/SGC/TAG/ACE graded data.
- **Pricing / commercial use:** Free $0 (100 req/day, non-commercial) → Hobby $9.99/mo (1,000/day,
  non-commercial) → Starter $19.99/mo (2,500/day, non-commercial) → **Pro $49.99/mo (10,000/day,
  commercial use included)** → Business $99.99/mo (50,000/day, commercial). **Commercial use
  requires the $49.99/mo tier or above** — the cheap tiers are personal-use-only, the same shape of
  trap that made PPT's $9.99 plan a non-starter for us.
- **Rate limit:** 10,000 req/day at the commercial-eligible Pro tier — comfortably above even the
  high end of our sold-rotation throughput range (§0a) if every queue item needed a call, though as
  with PriceCharting the actual design should target the uncomped tail, not every item (see §3).

### 2.2 PokeInvest (pokeinvest.io)

**Sources:** https://www.pokeinvest.io/data-api (checked 2026-12-01), https://www.pokeinvest.io/terms,
https://www.pokeinvest.io/data-licensing.

- **Coverage:** aggregates "2.6 million completed sales" across eBay, TCGplayer, Goldin, Fanatics,
  Heritage, MySlabs, Pristine. Explicitly raw/ungraded by **seller-stated condition** (NM/LP/MP/HP),
  with a median computed only "when three or more sales exist within the analysis window" — an
  honest small-sample guard, similar in spirit to our own `sample_size` nullability design for
  PriceCharting.
  **Coverage on our 20 sample cards could not be checked** — the public homepage search requires
  creating a free account to see results (confirmed via fetch: the only path to results is
  "Create Free Account" / "Log in"), which the task rules forbid. Stated plainly rather than
  guessed.
- **API shape:** the best-specified of the four for granularity — per-grade population + price
  (PSA 1–10, CGC, BGS tiers), per-condition raw breakdown, **and** a `/sales` endpoint returning up
  to 500 of the newest **individual transaction rows** (date, price, grader, platform, listing URL)
  — the only one of the four vendors here that documents true per-sale rows rather than aggregates
  only.
- **Pricing:** Free tier 1,000 calls/**month** (not /day); **Data API $29/month → 10,000
  calls/month** (≈330/day average — note this is a monthly cap, materially smaller than
  tcgapi.dev's or HobbyCardIndex's daily caps at a comparable price); Bulk CSV export $79/mo or
  $790/yr; a separate "Data Licensing" track starting at **$500/month** aimed at
  "marketplaces, shops and POS, lenders, insurers, funds, and app developers" with
  "redistribution and white-label on request."
- **Commercial-use terms — unresolved conflict, flag before proceeding.** The product page
  (`/data-api`) frames attribution ("show 'Prices by PokeInvest' linking to pokeinvest.io wherever
  the data appears") as the price of the **free** tier — implying display-with-attribution is a
  contemplated, permitted use. But the general site Terms of Service (`/terms`) contains a broad
  Acceptable-Use prohibition on "reproduc[ing], redistribut[ing], or resell[ing] any data obtained
  from the Service," with no visible carve-out distinguishing "display a single looked-up price on
  our own card page" from "redistribute a dataset." These two pages are in tension for exactly our
  use case (we'd be calling their API and showing the returned number to our users, not reselling
  their dataset). **This needs a direct written answer from PokeInvest before any build decision** —
  the same category of risk that bit us with PPT's $9.99 plan silently forbidding commercial use.
  Do not treat the $29/mo tier as cleared for our use case without that confirmation.

### 2.3 HobbyCardIndex (hobbycardindex.com)

**Sources:** https://hobbycardindex.com (homepage, checked 2026-12-01); developer/pricing detail
reconstructed from search-indexed snippets of `/developers` (the page itself required an account to
browse cards, and a direct re-fetch of the developers page for exact tier call-limits 403'd on
retry — treat the per-tier numbers below as medium-confidence, same caveat as eBay MI's access
prose).

- **Coverage:** "about 96,000 Pokémon" cards within a 16M+ card multi-TCG/sports catalog. Public
  marketing copy claims "Full eBay sold history" and individual sale rows, but **the card browse/
  search itself requires free account creation** ("your first 25 cards" free) — **coverage on our
  20 sample cards could not be checked** without creating an account, which the task rules forbid.
  Stated plainly rather than guessed.
- **API shape:** documented as returning **individual transaction rows** — `soldAt, price, grade,
  gradingCompany, title, auction, saleType, askingPrice, priceKnown, bids, source, url` — plus
  aggregate summary stats (avg/low/high/count) on the same call. If accurate, this is the most
  granular per-sale shape of the four, on par with PokeInvest's `/sales` endpoint.
- **Pricing (search-snippet reconstruction, confirm before acting):** Enterprise (internal use only)
  $49.99/mo or $499.99/yr; **Commercial Lite $99/mo**; Commercial Growth Lite $249/mo; Commercial
  Growth $499/mo; Platform from $1,500/mo. Rate limits scale from ~10 req/sec (Lite) to ~50 req/sec
  (Platform); the internal-use Enterprise tier is 1 req/sec up to 100,000/day but **explicitly not
  for public-facing use** — a commercial tier is required for exactly our deployment (serving data
  to our own app's end users), starting at $99/mo.
- **Commercial-use terms:** "Commercial license" required for any public-facing use; mandates "one
  link back to hobbycardindex.com somewhere on your website" and prohibits reselling or bulk
  redistribution — a clean, unambiguous requirement (unlike PokeInvest's internal tension above),
  but the **most expensive** of the three live alternatives at $99/mo minimum for our deployment
  shape.

### 2.4 Noted but not fully evaluated: PokeTrace (poketrace.com)

Found during this research and worth recording even though it's weaker than the three above for
our specific need (no per-sale rows), because it's the one vendor whose coverage could actually be
spot-checked for free:

- **Pricing:** Free $0 (100/day, personal-use-only) → Pro $19.99/mo (10,000/day) → Growth $49.99/mo
  (50,000/day) → Scale $98/mo (100,000/day) → Business $399.99/mo (1,000,000/day). Pro and above
  include commercial use, with a clean, specific carve-out: **"Commercial use covers only
  PokeTrace's analytical pricing data: aggregated prices, sales statistics, trends and price
  history"** — and the terms (effective 2026-11-07, `poketrace.com/terms`) explicitly permit
  "store and cache the statistics in your backend and serve them to your application's users,"
  while prohibiting reselling/sublicensing bulk datasets or running "a competing data API." This is
  the **cleanest, least ambiguous commercial-use language of any vendor checked here**, PokeInvest's
  internal conflict included.
- **API shape:** `/v2/cards` + `/v2/cards/{id}`, pricing structured "grade, then market, then
  source" — `TierPrice` fields are aggregates only: `avg/low/high/median`, rolling `avg1d/7d/30d`
  and `median3d/7d/30d`, `saleCount`, `trend`, `confidence`. **No per-sale rows, no explicit
  finish breakdown** (normal/holo/reverse-holo isn't a documented field — it's folded into "which
  card variant you looked up," same as PriceCharting). This is why it's listed as a fourth option
  rather than one of the three headline alternatives — the task asked about raw sold data shape,
  and PokeTrace's shape is closer to PriceCharting's (aggregate, no per-sale ledger) than to
  PokeInvest's or HobbyCardIndex's (per-sale rows).
- **Coverage spot-check (public `/catalog?q=` search pages, free, no key — checked 2026-12-01)**
  against 5 of our 20 sampled cards:

  | Our card (set, #, our TCG price) | Band | PokeTrace result |
  |---|---|---|
  | Charizard, Base Set 004/102, $699.98 | $500+ / pre-2010 | Found: Charizard Holofoil listed at **$698** — 1.00× our TCG price, strong agreement |
  | Entei & Raikou Legend (bottom), Unleashed 91/95, $264.99 | $100–500 | Found: **$265** — 1.00× agreement, essentially exact |
  | Shining Gyarados, Neo Revelation 65/64, $1,400.00 | pre-2010, $500+ | Found (Unlimited Holofoil): **$750** — 0.54× our TCG price, a large gap in the direction PriceCharting's condition-mix issue already predicts (vintage secret rares) |
  | Skarmory, Expedition 027/165, $195.94 | $100–500 | Found (Reverse Holofoil, #27): **$55–$70** — 0.28–0.36×, a large gap; plausibly a holo/edition mismatch rather than a genuine market read, i.e. the same name-matching ambiguity PriceCharting's resolver table exists to catch |
  | Pikachu, WoTC Promo 26/53, $106.11 | pre-2010 | No exact `#26/53` match surfaced among several WoTC-promo Pikachu variants ($25–$361) — **inconclusive**, consistent with PriceCharting's own documented promo/staff name-matching trouble |

  **Read on this:** real coverage exists for mainstream vintage chase cards, strong agreement on 2
  of 5, and the same two failure modes PriceCharting already has (vintage condition-mix divergence;
  promo/variant name-matching ambiguity) rather than new ones. Not evidence this is a *better*
  second source than PriceCharting — more evidence that "aggregate, sold-derived, vintage-focused"
  vendors in this space converge on the same gaps.

---

## 3. Recommendation

**Submit the eBay Marketplace Insights application in §1e now, as a free parallel track — but do
not plan engineering around it.** It is the structurally cleanest fix (first-party eBay data, the
only one of these fully "ours" to interpret), so it costs nothing but the operator's time to start
the clock. But it is a long-lead, low-certainty-of-approval application per community reports, its
sold window is only 90 days (worse than PriceCharting's point-in-time aggregate for vintage-chase
cards that trade rarely), and its caching terms are the one open question that could make it
unbuildable even if granted — not something to discover after approval. Treat it as a background
application, not the next build.

**For a near-term second vendor, PokeInvest is the most promising technical fit (per-sale rows at
$29/mo for 10,000 calls/month), but it has the one commercial-use conflict in this doc that must be
resolved in writing before any build spend** — email PokeInvest, ask explicitly "does the $29/mo
Data API tier permit displaying a looked-up price, with attribution, on a single card's detail page
in our own commercial product," and get that in writing. If the answer is yes, it's the clear
pick: individual sale rows (which neither PriceCharting nor PokeTrace offer) would let us show an
actual last-sold date/price instead of an aggregate, closing part of the "PriceCharting is a current
value with no sample size or recency" gap called out in §4 of the feasibility spike. If the answer
conflicts with our use case, **HobbyCardIndex Commercial Lite ($99/mo)** is the fallback — same
per-sale-row shape, unambiguous commercial terms, but 3.4× the cost and its coverage is unverified
(account-gated).

**Cost at our volume:** none of these should be sized to the full 1,500–3,000 cards/day sold-worker
throughput (§0a), nor to the 13,298-card headline gap — most of that is sub-99¢ cards
`low_value_guard` already excludes from pricing entirely. The real one-time target (§0a) is **~4,700
cards**: 1,073 uncomped ≥$0.99 + 2,842 asking-only ≥$0.99 + 786 PriceCharting comps Part 1 flagged
as uncorroborated (concentrated at $5–500, mostly wrong-variant/printing matches) that a second
vendor could corroborate or override. At that volume, **PokeInvest's $29/mo-for-10,000/calls-month
cap is comfortable, not tight** — clearing the full ~4,700-card backlog fits in a single month with
room to spare for steady-state new-release/price-change volume afterward, using a resolve-once
mapping table (the `pokemon_card_pricecharting_id` pattern) so already-resolved cards aren't
re-queried. tcgapi.dev's $49.99/mo-for-10,000/day and HobbyCardIndex's $99/mo entry tier both have
far more headroom than this volume needs — they only become relevant if the steady-state trickle
turns out much larger than expected, or if PokeInvest's commercial-terms question (§2.2) doesn't
resolve favorably.

**Integration effort sketch** (if a vendor clears its commercial-terms question): follows
`PRICECHARTING_FEASIBILITY_SPIKE.md` §6/§8 almost exactly — a new `source` value, a resolve-once
catalog→vendor-id mapping table (per §6's point, name-matching on promos/staff cards needs a
low-confidence-match review queue regardless of vendor), a new fallback leg in
`market_sold_comps_ingest_card.ts` placed in the chain per invariant #1 (the queue worker stays the
sole writer), and a `soldCompSource.ts` badge distinct from both "PriceCharting" and "eBay sold" —
**especially if the new vendor returns true per-sale rows**, because that's a materially different
trust tier than PriceCharting's point aggregate and deserves its own badge/confidence rather than
being folded in, mirroring Part 1 of this workstream's TCG-agreement design (badge, don't blend).
Budget/rate gating follows the same budget-counter idiom as PPT/PriceCharting/Browse.

**Risks:**
- Every non-PPT, non-PriceCharting vendor surveyed here is itself a small company reselling/
  aggregating the same underlying eBay-sold signal (directly or via scraping-adjacent methods) —
  i.e. the single-vendor risk this workstream exists to reduce doesn't fully go away, it becomes
  "two small vendors instead of one," unless eBay MI itself eventually lands.
  `docs/decisions/PRICECHARTING_FEASIBILITY_SPIKE.md`'s own vendor table already rejected 130point
  for exactly this reason (no clean licensable API after eBay locked down sold-data access); the
  same structural squeeze applies to any new entrant here, so expect this landscape (pricing,
  terms, even which domains are live — see the tcgapi.net dead end) to keep shifting.
  `apify.com`'s eBay-scraping actors are reported (per search results) to be broadly blocked by eBay
  as of 2026-09, which is further evidence the clean-API space here is shrinking, not growing.
- Coverage on our actual catalog is unverified for 3 of the 4 vendors (tcgapi.dev, PokeInvest,
  HobbyCardIndex) — the PokeTrace spot-check (§2.4) shows even a vendor with public coverage has the
  same vintage condition-mix and promo-name-matching failure modes PriceCharting already has, so
  there's no guarantee a paid trial of the other three would look meaningfully better once tested.
  **Recommend a one-month paid trial of whichever vendor clears its commercial-terms question,
  measured against a sample before any wider build**, same evidence bar `PRICECHARTING_FEASIBILITY_SPIKE.md`
  §8.6 used.
- None of these vendors publish a recency/sample-size field as consistently as we'd want for the
  honesty layer (`soldCompSource.ts`) — expect the same "represent it honestly, don't fabricate a
  sample size" design call PriceCharting's integration already had to make (§6 of that doc).

## 4. What is not verified

- Exact eBay Marketplace Insights field-level access/approval SLA and whether approval would share
  Browse's 5,000/day quota or get its own — could not get a live read of the gated developer
  portal; reconstructed from search snippets and a third-party OpenAPI mirror.
- eBay's current (2026) caching/retention clause for Marketplace Insights specifically — the
  License Agreement text pulled here is reconstructed from search snippets of a page that returned
  a sign-in wall to direct fetch, and some of the caching language found is from older (Finding-era)
  guidance that may or may not still apply verbatim to MI. **This is the single most important open
  question for §1 and is flagged as such in the draft application text.**
  https://developer.ebay.com/updates/blog/2018_license_update is the one dated reference that
  confirms terms have moved before.
  https://developer.ebay.com/join/api-license-agreement is the canonical page to re-read once an
  application is underway.
- Coverage of our catalog on tcgapi.dev, PokeInvest, and HobbyCardIndex — none offer a working
  unauthenticated search that returns real card data to a non-JS fetch; all three would need either
  an API key or an account to check, which the task rules forbid. Explicitly not guessed at.
- Exact current per-tier rate limits for HobbyCardIndex (`/developers` page 403'd on a second fetch
  attempt; numbers here are from an earlier successful fetch and a third-party mirror, not
  double-confirmed).
- Whether PokeInvest's `/terms` "no redistribution" clause and `/data-api` attribution-for-display
  framing are actually reconcilable for our use case — this needs a direct answer from PokeInvest,
  not an inference from two differently-scoped pages.
- Whether any of these vendors' Pokémon coverage extends meaningfully into the staff/prerelease/
  error-card tail that PriceCharting was specifically bought to cover (§3 of
  `PRICECHARTING_FEASIBILITY_SPIKE.md`) — the spot-check sample here was general vintage/chase
  cards, not that specific tail, because none of the public, keyless pages let us search for those
  obscure variants reliably.

## 5. Every URL relied on

- https://developer.ebay.com/api-docs/buy/marketplace-insights/overview.html
- https://developer.ebay.com/api-docs/buy/marketplace-insights/resources/item_sales/methods/search
- https://developer.ebay.com/api-docs/buy/marketplace-insights/release-notes.html
- https://developer.ebay.com/develop/buying-apps/research-apis
- https://developer.ebay.com/develop/get-started/api-call-limits
- https://developer.ebay.com/join/api-license-agreement
- https://developer.ebay.com/updates/blog/2018_license_update
- https://www.ecommercebytes.com/2025/07/18/ebay-restricts-developers-from-using-its-data-to-train-ai/
- https://community.ebay.com/forum/ebay-developers-program-57950/topic/marketplace-insights-api-access-request-developer-support-ticket-portal-failing-481203/
- https://community.ebay.com/t5/eBay-APIs-Talk-to-your-fellow/Marketplace-Insights-API-access/m-p/34846779
- https://community.ebay.com/t5/RESTful-Sell-APIs-Marketing/Marketplace-Insights-API-scope-request-issue/m-p/34730013
- https://raw.githubusercontent.com/brandon14/ebay-sdk-php/main/api-specs/buy_marketplace_insights_v1_beta_oas3.yaml
- https://tcgapi.net
- https://tcgapi.dev
- https://tcgapi.dev/explorer
- https://www.pokeinvest.io/data-api
- https://www.pokeinvest.io/terms
- https://www.pokeinvest.io/data-licensing
- https://hobbycardindex.com
- https://poketrace.com
- https://poketrace.com/pricing
- https://poketrace.com/docs
- https://poketrace.com/docs/cards
- https://poketrace.com/docs/price-history
- https://poketrace.com/terms
- https://api.poketrace.com/v2/openapi.json
- https://poketrace.com/catalog?q=... (Charizard Base Set, Shining Gyarados Neo Revelation,
  Skarmory Expedition, Pikachu WoTC promo, Entei Raikou Legend — the five live spot-checks in §2.4)

(All accessed/re-verified 2026-12-01 as part of this task.)

---

*This file documents research only, per the task's hard rule against signing up for or calling any
paid/key-requiring API. No account was created, no application submitted, no paid call made.*
