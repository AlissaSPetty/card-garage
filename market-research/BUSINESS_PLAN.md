# Business Plan — TCG Card Research & Pricing Platform

> **Version 1.1 · May 2026**

---

## Executive Summary

This platform is a Pokémon TCG market-intelligence tool that gives card sellers and collectors a unified, real-time pricing dashboard that no public tool currently provides. It automatically syncs the full TCGplayer catalog nightly, tracks eBay sold-sale averages and active Buy-It-Now listings per card *and* per finish (Normal, Holo, Reverse Holo), and surfaces the 24 fastest-moving cards on any given day.

The immediate state is a private internal tool. The opportunity is to turn it into a **subscription SaaS** for the tens of thousands of serious Pokémon TCG sellers who today juggle three to five browser tabs, manual spreadsheets, and paid eBay Terapeak subscriptions — only to still miss the nuance of per-finish pricing and live arbitrage signals.

**Target outcome (12 months):** 500 paying subscribers generating $75k–$150k ARR at a $12–$25/month price point, operated by a small team with near-zero marginal infrastructure cost per additional user.

---

## 1. Problem Statement

### The market is fragmented and opaque

Pokémon TCG singles is an estimated **$500M–$1B+ annual secondary market** in the US alone (driven by set releases, YouTube influencer openings, and sustained collector demand). Yet sellers and collectors price cards by triangulating across multiple disconnected sources:

| Source | What it shows | What it misses |
|--------|--------------|----------------|
| TCGplayer marketplace | Listed prices (not actual sales) | Finish-level eBay sold data; speed of movement |
| eBay Terapeak | Sold comps (requires paid eBay subscription) | TCGplayer context; per-finish breakdown |
| eBay search (manual) | Raw sold listings | Aggregation; signal-to-noise filtering |
| 130point / PriceCharting | Historical sold averages | Live velocity; multi-platform view |
| Pokémon Price Memory / CardTrader | Price guides | eBay sold truth; finish granularity |

**The core pain points:**

1. **Finish blindness.** A Holo and a Reverse Holo of the same card have different prices. No aggregator cleanly splits these out across both TCGplayer and eBay.
2. **Staleness.** Most tools update once a day or less; prices on hot sets move intraday.
3. **Velocity blindness.** Knowing *what* a card is worth is less valuable than knowing *which cards are moving fastest* right now.
4. **Tool switching tax.** Checking three platforms for one pricing decision is slow; at scale (dozens or hundreds of cards per session) it becomes the primary operational bottleneck.

### Who suffers most

- **Professional and semi-professional eBay sellers** listing Pokémon singles at volume (10–500 cards/week).
- **Card shop owners** pricing trade-ins and buylist offers who need fast, defensible comp data.
- **Collectors / flippers** making buy-sell decisions at card shows, LGS events, or eBay auctions in real time.

---

## 2. Solution

A single-pane-of-glass research dashboard that automatically aggregates:

- **Full TCGplayer catalog** (250k+ cards) synced nightly from tcgcsv, with per-finish market/low/direct prices.
- **eBay sold comps** per card per finish — averaged from completed `findCompletedItems` results, refreshed on a smart queue that prioritizes the 24 hottest movers daily.
- **eBay BIN (active) comps** per card per finish, refreshed on a weekly cadence for the full catalog and on-demand for viewed cards.
- **Hot Movers strip** — the 24 cards with the largest TCGplayer price delta in the last cycle, the most actionable signal for time-sensitive decisions.
- **Per-card detail** — side-by-side TCGplayer + eBay sold + BIN with finish-level rows, delta indicators, and a historical price chart.

All data pipelines are automated. The user does nothing to keep prices fresh; they simply open the dashboard.

### Key differentiators

| Feature | This platform | Terapeak | 130point | PriceCharting |
|---------|--------------|---------|---------|--------------|
| Per-finish sold comps (Normal / Holo / RH) | ✅ | ❌ | ❌ | ❌ |
| TCGplayer + eBay in one view | ✅ | ❌ | Partial | ❌ |
| Live hot-movers velocity signal | ✅ | ❌ | ❌ | ❌ |
| Fully automated refresh (no manual trigger) | ✅ | ✅ | ❌ | ❌ |
| Card-level realtime push updates | ✅ | ❌ | ❌ | ❌ |

---

## 3. Market Opportunity

### Total addressable market (TAM)

- ~**3–5 million** active Pokémon TCG buyers/sellers on eBay US (eBay category data).
- ~**500,000** US-based TCGplayer sellers with active listings.
- Global Pokémon TCG market estimated at **$10.5B retail** (2024, Statista); secondary/resale estimated at **$1–2B** globally.

### Serviceable addressable market (SAM)

Focus on **serious resellers and shop owners** — people spending real time on pricing decisions:
- ~**50,000–100,000** semi-pro to professional Pokémon card sellers in North America and Western Europe.

### Serviceable obtainable market (SOM — Year 1)

- Target **500–2,000 subscribers** in the first 12 months via direct outreach and word-of-mouth in seller communities.
- At $15/month avg: **$90k–$360k ARR**.

### Market tailwinds

- Pokémon TCG remains resilient through gaming cycles; new set releases (multiple per year) spike demand and pricing volatility, increasing the value of real-time data tools.
- eBay's Terapeak (sold comps) was previously a paid add-on; its recent bundling into eBay seller subscriptions raises awareness of comp data as a workflow, but Terapeak still lacks finish granularity and TCGplayer integration.
- Creator economy around Pokémon (YouTube, TikTok unboxings) consistently drives card virality, creating unpredictable price spikes — exactly the scenario where a hot-movers velocity signal has the highest dollar value.

---

## 4. Product

### Current capabilities (MVP)

- Pokémon TCG card catalog with full TCGplayer product and price sync.
- eBay sold-comp averages per card per finish (Normal / Holo / Reverse Holo).
- eBay BIN (active listing) comps per card per finish.
- Hot 24 movers dashboard strip, updated daily.
- Per-card detail page with TCGplayer and eBay pricing tables.
- Realtime price push via Supabase Realtime (prices update live in the browser without reload).
- Finish-scope intelligence — automatically knows whether a given card can be a Holo vs Reverse Holo based on TCGplayer's own data.

### Near-term roadmap (Q3–Q4 2026)

1. **Public sign-up + Stripe billing** — Remove the hard-coded credential gate; add self-serve subscription tiers.
2. **BIN comps streamlining** — Apply the same queue-worker + pg_cron pattern to Browse API BIN comps (parallel plan already drafted).
3. **Catalog UX polish** — Generation-gated cache, smarter Hot 24 exclusivity, ingest-running status UX.
4. **Alert / watch list** — Let users pin cards and get email or push notifications when eBay sold price crosses a threshold.
5. **Price history charts** — Surface `market_sold_comp_snapshots` and `tcgplayer_price_snapshots` as interactive sparklines on the card detail page.

### Medium-term roadmap (2027)

6. **eBay listing prep integration** — Re-enable the listing pipeline for subscribers on a higher tier: auto-generate eBay draft listings pre-filled with comp-based pricing.
7. **Bulk pricing export** — CSV/JSON export for a filtered card set; useful for shop buylists and inventory management tools.
8. **Buylist / trade-in calculator** — Compare a scanned or entered card list against comp data in bulk; target card shops.
9. **Mobile app** — PWA or React Native; card show and LGS use case.
10. **Multi-TCG expansion** — MTG, One Piece, Lorcana follow the same architecture; the data model is largely generic.

---

## 5. Business Model

### Subscription tiers (proposed)

| Tier | Price | Target user | Key limits |
|------|-------|-------------|------------|
| **Free** | $0 | Casual collectors | Top 100 cards by activity; current prices only (no price history); no BIN comps |
| **Pro** | $12/mo | Active sellers | Full catalog; 90-day price history; BIN comps; CSV export |
| **Shop** | $25/mo | Card shops / power sellers | Everything in Pro; bulk pricing export; watch lists; buylist calculator (roadmap); priority support |
| **Enterprise** | Custom | Multi-location shops, tools vendors | API access; white-label; custom data feeds |

### Why these price points work

- eBay Terapeak (the closest existing comp tool) is included in eBay's $27.95/month Store subscription but provides no TCGplayer integration and no finish granularity.
- 130point charges ~$9.99/month for its premium tier; PriceCharting offers no recurring subscription.
- At $12/month, the platform pays for itself with **one better pricing decision per month** for most sellers (e.g., knowing a Reverse Holo sells for $3 more than Normal on eBay).

### Unit economics (illustrative, Year 1)

| Metric | Value |
|--------|-------|
| Average contract value (ACV) | $180/year ($15/mo blended) |
| Gross margin | ~85% (Supabase + eBay API costs are near-fixed; not per-user) |
| Customer acquisition cost (CAC) | $20–$40 (community-led) |
| Payback period | 1–3 months |
| LTV (est. 18-month avg. retention) | $270 |
| LTV:CAC | 7–14× |

Infrastructure costs are **nearly fixed regardless of user count** because the heavy work (catalog sync, eBay API calls) is bounded by eBay API quotas and pg_cron schedules, not by the number of users reading the data.

---

## 6. Go-to-Market Strategy

### Phase 1 — Community seeding (Months 1–3)

The Pokémon TCG reseller community is concentrated in a handful of high-signal channels:

- **Reddit:** r/PKMNCollectors, r/PokemonCardValue, r/pokemoncardmarket (~1.5M combined members).
- **Discord:** Major TCG seller Discord servers (TCGplayer community, individual YouTuber servers).
- **YouTube:** Reach out to mid-tier Pokémon TCG seller channels (10k–200k subscribers) for organic demos/reviews.
- **TikTok/Instagram:** Short-form demos showing the hot-movers feature catching a card spike in real time.

**Tactic:** Launch a free tier with a compelling limitation (e.g., top 100 cards only). Post a demo showing the hot-movers strip catching a card that spiked 40% overnight. Invite people to join the waitlist. Convert to paid via in-app upgrade.

### Phase 2 — Direct outreach to card shops (Months 3–6)

Card shops are underserved: they run buylists manually and have no fast way to price trade-ins. Target:

- Local game stores (LGS) with active Pokémon singles buying.
- Online-focused Pokémon shops on eBay, TCGplayer, and Whatnot.

**Tactic:** Offer a 30-day free trial of the Shop tier. Provide a 1-page "how to use this for buylist pricing" cheat sheet. Target ~500 shops for cold outreach.

### Phase 3 — SEO and content (Months 4–12)

- Build public-facing card price pages (no login required) indexed by card name + set + finish.
- Target long-tail queries: *"[card name] eBay sold price"*, *"[card name] reverse holo price"*.
- Funnel organic visitors into the free tier, then upsell.

### Channels summary

| Channel | Cost | Time to results | Priority |
|---------|------|-----------------|---------|
| Reddit / Discord community posts | $0 | Weeks | High |
| YouTube influencer outreach | $0–$500/video | 1–3 months | High |
| Card shop cold outreach | Low (time) | 1–2 months | High |
| SEO / public price pages | Low (dev time) | 3–9 months | Medium |
| Paid social (Facebook/Instagram) | $500–2k/mo | 1–2 months | Low (later) |

---

## 7. Competitive Landscape

| Competitor | Strengths | Weaknesses | Threat level |
|------------|-----------|------------|-------------|
| **Terapeak (eBay)** | Native eBay data; included in eBay Store subscription | No TCGplayer data; no per-finish split; clunky UX; US-only focus | Medium |
| **130point** | Clean UI; eBay sold history; established brand | No TCGplayer integration; no finish granularity; no BIN comps; manual searches | Medium |
| **PriceCharting** | Multi-TCG; large catalog; free tier | Slow updates; no finish split; no live velocity | Low |
| **TCGplayer built-in** | Native marketplace data; largest US buyer base | No eBay data; no sold comps; not a research tool | Low |
| **eBay Terapeak Advanced** | Deep eBay data | Same weaknesses as Terapeak; no TCG-specific taxonomy | Low |
| **Custom spreadsheets / Zapier** | Free; fully custom | Zero automation; huge time cost; no velocity | Indirect |

**Defensible moat:**
1. **Finish-level data model** — requires understanding TCGplayer's per-finish pricing schema and the eBay search heuristics to separate Holo from Reverse Holo results; non-trivial to replicate.
2. **Speed of updates** — pg_cron queue worker + hot-movers prioritization means the 24 cards sellers care most about today are always fresh.
3. **Catalog depth** — 250k+ cards with TCGplayer product IDs means every obscure set is covered, not just trending cards.

---

## 8. Technology & Architecture

### Why this architecture is a business asset

The platform was deliberately built for low operational cost at scale:

- **Supabase** provides Postgres, auth, edge functions, realtime, and storage — a single managed platform that eliminates the need for a separate cache layer, message broker, or CDN for most use cases.
- **pg_cron + pg_net** run all scheduled data pipelines directly in the database, eliminating GitHub Actions and external cron services.
- **Token-bucket budget control** on the eBay API (`ebay_finding_budget`) means API costs are capped and predictable regardless of user growth.
- **Read-only frontend for sold comps** — adding 10,000 users increases read query load, not eBay API call volume. The eBay quota is consumed only by the background queue worker.

### Scalability path

| Bottleneck | Current limit | Mitigation |
|-----------|--------------|------------|
| eBay Finding API | 5,000 calls/day default | Token bucket; priority queue focuses budget on hot cards |
| eBay Browse API | OAuth client credentials; rate limits | Queue + weekly batch + on-demand per-card |
| Supabase Realtime | Connection limits on lower tiers | Upgrade plan as user count grows; connection pooling |
| Postgres read load | Scales with Supabase compute | Connection pooler (PgBouncer built-in); caching layer if needed |
| Edge Function cold starts | <500ms on Deno | Keep-warm pg_cron calls; acceptable for background work |

---

## 9. Financial Projections

### Revenue model assumptions

- Free tier converts to paid at 8–12% within 90 days.
- Blended ARPU: $15/month.
- Monthly churn: 4% (→ avg. 25-month LTV).
- CAC: $30 (community-led; minimal paid spend).

### 18-month revenue forecast

| Month | Free users | Paid users | MRR | Notes |
|-------|-----------|-----------|-----|-------|
| 1 | 100 | 5 | $75 | Soft launch; waitlist |
| 3 | 500 | 40 | $600 | Reddit/Discord push |
| 6 | 1,500 | 150 | $2,250 | Shop outreach; SEO begins |
| 9 | 3,000 | 350 | $5,250 | Influencer coverage |
| 12 | 6,000 | 600 | $9,000 | SEO traffic compounding |
| 18 | 12,000 | 1,200 | $18,000 | $216k ARR run rate |

### Cost structure (Year 1)

| Cost | Monthly estimate |
|------|-----------------|
| Supabase Pro/Team plan | $25–$599/mo (scales with usage) |
| eBay Developer Program | $0 (free tier sufficient initially) |
| Domain + hosting (frontend) | $20–$50/mo |
| Email service (transactional) | $20–$50/mo |
| Stripe fees (2.9% + $0.30) | ~$270/mo at $9k MRR |
| Founder time (not paid) | — |
| **Total hard costs** | **~$400–$1,000/mo** |

**Gross margin at $9k MRR:** ~89%. The business becomes cash-flow positive before 100 paying subscribers.

---

## 10. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| eBay API access revoked or quota reduced | Low | High | Diversify to eBay Browse API; explore eBay Partner Network; cache aggressively |
| TCGplayer changes tcgcsv data format | Medium | High | Monitor tcgcsv changelogs; abstract parsing layer; have fallback to direct TCGplayer scrape |
| TCGplayer or eBay builds a native competing tool | Low | High | Speed to market; finish-level differentiation; community network effects |
| Low conversion from free to paid | Medium | Medium | A/B test limits; add paid-only features (watch lists, alerts, export) |
| Supabase pricing increases | Low | Medium | Architecture is portable to any Postgres host; Edge Functions can move to Cloudflare Workers |
| Pokémon TCG market contracts | Low | Medium | Architecture is TCG-agnostic; expand to MTG, One Piece, Lorcana on the same stack |
| Small team / solo founder burnout | Medium | High | Keep scope tight; automate ops aggressively (already done for data pipelines); hire a part-time contractor after $3k MRR |

---

## 11. Team & Resource Needs

### Current state

The codebase, data model, and core pipelines are **production-ready** for internal use. The primary engineering work remaining before a public launch is:

1. Self-serve auth (email signup, password reset).
2. Stripe subscription integration.
3. Tier-based access control (RLS + application layer).
4. Public marketing page / landing page.

Estimated **4–8 weeks of part-time engineering work** to reach a paid-capable public beta.

### Hiring roadmap

| Role | When | Rationale |
|------|------|-----------|
| Marketing / community manager | Month 3 (contract) | Accelerate Reddit/Discord/YouTube outreach |
| Full-stack engineer | Month 9 (part-time) | BIN comps streamlining; mobile; alert system |
| Customer success | Month 12 | Shop tier retention; onboarding |

---

## 12. Success Metrics

| Metric | 6-month target | 12-month target |
|--------|---------------|----------------|
| Paying subscribers | 150 | 600 |
| MRR | $2,250 | $9,000 |
| Free tier signups | 1,500 | 6,000 |
| Free-to-paid conversion | 10% | 10% |
| Monthly churn | <5% | <4% |
| Avg. session duration | >5 min | >7 min |
| Cards with fresh eBay sold data (<24h) | 24 (hot movers) | 24 + on-demand |
| Data pipeline uptime | >99% | >99.5% |

---

## 13. Why Now

1. **eBay Terapeak confusion** — eBay's recent bundling changes have created uncertainty about what's included in which seller tier; sellers are actively looking for independent alternatives.
2. **Pokémon TCG at sustained high demand** — Post-2020 spike, the market has plateaued at a structurally higher level than pre-2020, with a large cohort of new collectors who became serious resellers.
3. **No finish-aware competitor exists** — The finish-level data model is a genuinely unoccupied market position. The first player to own it cleanly wins the category.
4. **Infrastructure is built** — The hardest engineering work (catalog sync, eBay API integration, queue architecture, realtime UI) is already done. The delta to a launchable SaaS is weeks, not months.

---

## 14. Future Vision — Collector Portfolio App

### Overview

The next major product surface within this platform is a **personal collection tracker** built on top of the same pricing infrastructure. Collectors will be able to log what they own — individual singles at any quantity and sealed products at any quantity — and instantly see a live portfolio dashboard that tracks the value of everything they hold.

This is a fundamentally different user than the seller. Collectors are not trying to price cards to list them; they want to know **what their collection is worth today** and **which items in it are moving the most**.

---

### Core collector features

#### Collection management

- **Add individual cards** — search the full 250k+ card catalog, select a finish (Normal / Holo / Reverse Holo), and log a quantity (e.g., "3× Charizard ex Holo").
- **Add sealed products** — log sealed booster boxes, elite trainer boxes, blister packs, and other sealed SKUs from the TCGplayer product catalog, with quantity tracking.
- **Condition notes** — optional per-item condition tag (Raw, PSA 10, CGC 9.5, etc.) with user-entered purchase price for cost-basis tracking.
- **Bulk import** — CSV or TCGplayer collection export import for users migrating from spreadsheets.

#### Portfolio value dashboard

- **Total portfolio value** — sum of current market prices (TCGplayer market + eBay sold blend, configurable) across all holdings, updated automatically as prices refresh.
- **Today's biggest movers** — a personal hot-movers strip showing which items in *the user's own collection* moved the most in the last 24 hours, in both dollar and percent terms. Leverages the same `market_sold_comp_snapshots` and `tcgplayer_price_snapshots` data already being captured.
- **Gain / loss view** — if purchase price is logged, show unrealized gain/loss per item and for the full portfolio.
- **Value over time chart** — portfolio valuation history built from daily snapshots, showing the arc of the collection's worth.

#### Price tracking intelligence

- **Per-finish tracking** — a collector who holds a Reverse Holo tracks the Reverse Holo price, not the Normal price. The finish-aware data model already supports this.
- **Sealed product price tracking** — sealed products have their own TCGplayer market prices; the same nightly sync that covers singles will cover sealed SKUs.
- **Automatic refresh priority** — items in any user's collection get added to the price-refresh priority queue, ensuring that actively held cards get fresher eBay sold data than non-held cards.
- **Price alerts** — notify users (email or push) when a collected item crosses a user-set threshold (e.g., "alert me when my Umbreon VMAX PSA 10 exceeds $400").

---

### Why this is a natural extension

The entire data foundation required for this feature already exists:

| Collector need | Existing asset |
|---------------|---------------|
| Card catalog to search | `pokemon_card_images` (250k+ cards, synced nightly) |
| Per-finish price data | `market_sold_comps`, `tcgplayer_prices_by_finish` |
| Price history | `market_sold_comp_snapshots`, `tcgplayer_price_snapshots` |
| Hot-movers signal | `dashboard_hot_movers`, `tcgplayer_card_price_delta_sign` |
| Realtime price push | Supabase Realtime on `market_sold_comps` |
| Sealed product SKUs | TCGplayer sealed product data in the existing catalog |

The only net-new work is:
1. A `user_collection_items` table (user, card/product id, finish, quantity, condition, purchase price).
2. A portfolio value aggregation query / materialized view.
3. The collector dashboard UI surface.
4. Optionally: a per-user refresh priority signal fed into `market_sold_finish_queue`.

---

### Market opportunity for collectors

- The collector addressable market is **significantly larger** than the seller market. Pokémon TCG has an estimated **35–40 million** players and collectors worldwide; even a fraction represents a massive top-of-funnel.
- Existing collection trackers (Dex Collector, TCGplayer's "My Collection") lack eBay sold data, finish granularity, and velocity signals — the same gaps that differentiate this platform for sellers.
- The collector feature creates a **second growth engine** via social sharing: collectors sharing portfolio screenshots or "biggest movers in my collection today" posts are organic marketing.

### Monetization fit

The collector feature fits naturally into a **Collector tier** alongside the existing seller tiers:

| Tier | Price | Primary user |
|------|-------|-------------|
| **Collector Free** | $0 | Unlimited tracked items; current prices only (no price history or portfolio value-over-time chart) |
| **Collector Pro** | $8/mo | Unlimited items; full price history; portfolio value-over-time chart; price alerts; sealed products |
| **Seller Pro** | $12/mo | Full research dashboard (existing) |
| **Collector + Seller** | $18/mo | Everything bundled; target power users who both collect and sell |

The collector tier targets a **lower price point** to maximize reach into the hobbyist market, while the seller tier retains premium pricing for the professional workflow.

---

### Phased delivery

| Phase | Scope | Timeline estimate |
|-------|-------|-------------------|
| **C1 — Core collection** | Add/remove cards + sealed; quantity + finish; basic list view | 3–4 weeks |
| **C2 — Portfolio value** | Total value + per-item value using existing price data | 1–2 weeks |
| **C3 — Mover dashboard** | Personal hot-movers strip from collection; delta indicators | 2 weeks |
| **C4 — History + gain/loss** | Value-over-time chart; purchase price; unrealized P&L | 2–3 weeks |
| **C5 — Alerts + refresh priority** | Price alerts; boost refresh queue for held items | 2–3 weeks |
| **C6 — Social + sharing** | Shareable portfolio snapshot; embeddable card value widget | Future |

---

## 15. Future Vision — Inventory Scanner

### Overview

A **scan-to-inventory** feature that lets sellers and collectors build their working inventory by photographing or scanning physical cards directly into the platform. Rather than manually searching for each card, a user points their phone camera at a card (or a stack of cards) and the system identifies it, matches it to the catalog, and adds it to their personal inventory with current market pricing attached — all in seconds.

This closes the last gap between the physical and digital worlds for card sellers: the platform already knows what every card is worth; the scanner makes it effortless to tell the platform what you actually have.

---

### Core scanner features

#### Card identification

- **Camera scan (mobile)** — point the device camera at a card; the app extracts the card name, set symbol, and collector number from the image and performs a catalog lookup against `pokemon_card_images`.
- **Barcode / QR scan** — scan sealed product barcodes (booster boxes, ETBs, blisters) to identify the product and add it to sealed inventory without manual search.
- **Batch scanning mode** — continuous scan mode for processing a pile of cards in sequence; each confirmed match is queued before the user moves to the next card, minimizing friction at high volume.
- **Manual confirm + correct** — every scan presents a match card for quick confirmation; the user can override the detected finish or quantity before committing.

#### Inventory management

- **Unified inventory view** — all scanned items appear in a searchable, filterable inventory list grouped by set, rarity, or value.
- **Quantity tracking** — scanning the same card multiple times increments the count; quantities are editable.
- **Finish detection** — the scanner attempts to infer finish (Holo vs Reverse Holo vs Normal) from the card's visual appearance; user confirms or overrides.
- **Condition tagging** — after each scan, optionally tag condition (Raw, PSA graded, etc.) and purchase/acquisition price.
- **Export** — export full inventory as CSV or push directly to a TCGplayer collection or eBay draft listings (higher-tier feature).

#### Pricing intelligence at scan time

- **Live price at scan** — each identified card immediately shows its current TCGplayer market price and eBay sold comp alongside the match confirmation screen.
- **Inventory value running total** — as cards are scanned in, the running portfolio value updates in real time.
- **Flag high-value cards** — cards above a configurable threshold (e.g., >$20) are visually flagged so sellers know to handle them separately.
- **Hot-mover badge** — cards currently in the platform's top-24 hot movers get a badge at scan time, surfacing urgency ("this card is moving fast right now").

---

### Why this feature matters for the business

| Problem it solves | Who feels it |
|-------------------|-------------|
| Manually searching hundreds of cards after a collection purchase is hours of work | Resellers buying collections or lots |
| Card shows require fast on-the-spot valuations with no time to type | Dealers and flippers at events |
| New collectors don't know what they have or what it's worth | Hobbyists inheriting or buying their first collection |
| Buylist pricing at a shop counter is slow and error-prone | Card shop owners |

The scanner is the **fastest path from physical card to market price** that exists in the Pokémon TCG space. No existing tool (TCGplayer app, Dex Collector, eBay) provides finish-aware identification with eBay sold comps shown at scan time.

---

### Technical approach

| Component | Approach |
|-----------|---------|
| Card identification | On-device ML model (TensorFlow Lite / Core ML) trained on card images, or cloud vision API (Google Vision / AWS Rekognition) for set symbol + collector number OCR |
| Catalog matching | Match extracted set + number against `pokemon_card_images`; high-confidence matches auto-confirm; low-confidence presents top 3 candidates |
| Finish inference | Heuristic from scan: holofoil pattern detection or brightness analysis; user confirms |
| Barcode lookup | Native device barcode scanner → ISBN/UPC → sealed product lookup in catalog |
| Mobile delivery | React Native app sharing auth + API layer with the web platform, or a PWA with camera access for a lower-build-cost first version |
| Offline support | Cache the card catalog locally for use at card shows with poor connectivity; sync inventory when back online |

---

### Monetization fit

The scanner is a **premium feature** that justifies a dedicated tier or add-on:

| Tier | Scanner access |
|------|---------------|
| Free | 20 scans/month (enough to try it) |
| Collector Pro ($8/mo) | Unlimited scans; personal inventory |
| Seller Pro ($12/mo) | Unlimited scans; inventory + listing prep export |
| Shop ($25/mo) | Unlimited scans; bulk batch mode; buylist integration; multi-user |

The scanner significantly increases the stickiness of the Seller Pro and Shop tiers — once a seller's inventory lives in the platform, switching costs rise substantially.

---

### Phased delivery

| Phase | Scope | Timeline estimate |
|-------|-------|-------------------|
| **S1 — Manual inventory** | Searchable add-to-inventory without scanning; foundation for scan layer | 2–3 weeks |
| **S2 — Barcode scan (sealed)** | Sealed product barcode → catalog lookup → add to inventory | 2 weeks |
| **S3 — OCR card scan (mobile web)** | Camera capture → set symbol + number OCR → catalog match | 4–6 weeks |
| **S4 — Batch mode + finish detection** | Continuous scan queue; holo pattern inference; bulk confirm UI | 3–4 weeks |
| **S5 — Native app** | React Native for better camera performance + offline support | 8–12 weeks |
| **S6 — Listing export** | Push scanned inventory to eBay drafts or TCGplayer bulk tool | 4 weeks |

---

## Appendix A — Key External Links

- eBay Finding API documentation: https://developer.ebay.com/devzone/finding/
- eBay Browse API documentation: https://developer.ebay.com/api-docs/buy/browse/overview.html
- tcgcsv (TCGPlayer data source): https://tcgcsv.com
- TCGplayer marketplace: https://tcgplayer.com
- Supabase: https://supabase.com

## Appendix B — Tech Stack Summary

| Layer | Technology |
|-------|-----------|
| Database | PostgreSQL (Supabase managed) |
| Backend / edge | Deno Edge Functions (Supabase) |
| Auth | Supabase Auth (email/password; expandable to OAuth) |
| Realtime | Supabase Realtime (WebSocket push) |
| Scheduling | pg_cron + pg_net (in-database) |
| Frontend | React 19, Vite 6, React Router 7, TanStack Query 5 |
| Storage | Supabase Storage (card images) |
| Billing (proposed) | Stripe Billing + Stripe Customer Portal |
| Analytics (proposed) | PostHog or Plausible (privacy-first, low cost) |
