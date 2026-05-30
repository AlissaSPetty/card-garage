# 130point

## Overview

| Field | Detail |
|-------|--------|
| **Product** | 130point.com + 130 Point mobile app |
| **URL** | https://130point.com |
| **Similarity tier** | **1 — Direct competitor** (eBay sold/active listing research) |
| **Primary user** | Collectors and sellers who need quick eBay sold price lookups across TCGs and sports |
| **Pricing** | Web search free; mobile app subscriptions $9.99–$39.99/mo (saved searches, watchlists, notifications) |
| **Platform** | Web + iOS/Android app |

130point is the most commonly cited free alternative to eBay Terapeak. It aggregates sold and active listings from eBay and several auction houses (Goldin, PWCC, Heritage, etc.). For Pokémon specifically, users run manual keyword searches — there is no structured card catalog, no finish taxonomy, and no TCGplayer cross-reference.

---

## What they do well

- **Free web access** — zero friction for ad-hoc sold price checks; strong word-of-mouth in collector communities.
- **Multi-marketplace sold search** — eBay plus high-end auction venues in one query; valuable for graded slabs and high-value singles.
- **Large sold listing corpus** — claims 15M+ sold items indexed; good for obscure or one-off listings.
- **Mobile watchlists** — premium tier lets users save searches and get notifications on ending auctions.
- **Simple UX** — no account required on web; minimal learning curve for show-floor price checks.
- **Cross-category** — sports, TCG, video games, memorabilia in one tool.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **No structured Pokémon catalog** | Users must craft search queries manually; no link to set, number, or official product ID. |
| G2 | **No per-finish sold comps** | Normal, Holo, and Reverse Holo prices are mixed in raw search results; no aggregated averages per finish. |
| G3 | **No TCGplayer integration** | Listed/market prices from the largest US singles marketplace are absent; users open a second tab. |
| G4 | **No velocity / hot-movers signal** | No dashboard showing which cards moved most in the last 24h; user must infer from individual searches. |
| G5 | **Manual, query-driven workflow** | Every price check is a new search; no automated refresh for a watchlist of cards. |
| G6 | **No BIN (active listing) comps alongside sold** | Active and sold are searchable but not paired per card/finish in a unified detail view. |
| G7 | **No collection or inventory layer** | Search tool only; no portfolio value, no personal movers, no scan-to-inventory. |
| G8 | **No realtime push on price changes** | Notifications are auction-ending focused, not market-price-delta focused. |

---

## Feature gap resolution scale (1–10)

Difficulty for **our platform** to implement the feature that fills each gap.

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | Full `pokemon_card_images` catalog with search/filter | **2** | Already built; public launch is mostly auth + billing |
| G2 | Per-finish eBay sold averages (`market_sold_comps`) | **2** | Core MVP already implemented |
| G3 | Side-by-side TCGplayer + eBay on card detail | **2** | Already in `CardDetailPage`; polish only |
| G4 | Global Hot 24 movers strip | **3** | Built via `dashboard_hot_movers`; extend UX |
| G5 | Automated queue refresh (`market_sold_enqueue_due`) | **4** | Built; extend to user watchlists (roadmap alerts) |
| G6 | eBay BIN comps per finish | **5** | Partially built; BIN queue streamlining in progress |
| G7 | Collector portfolio + inventory (Sections 14–15) | **6** | New tables + UI; pricing infra exists |
| G8 | Realtime Supabase push on comp updates | **3** | Already on sold comps; extend to collection view |

**Weighted opportunity score:** Low difficulty (avg ~3.4) — 130point gaps are largely already addressed by MVP.

---

## Positioning comparison

| Capability | 130point | Our platform (now) | Our platform (roadmap) |
|------------|:--------:|:--------------------:|:----------------------:|
| eBay sold lookup | ✅ Manual search | ✅ Automated per card/finish | ✅ + user collection priority |
| Per-finish sold averages | ❌ | ✅ | ✅ |
| TCGplayer prices | ❌ | ✅ | ✅ |
| eBay BIN comps | ⚠️ Manual | ✅ | ✅ Automated queue |
| Hot movers dashboard | ❌ | ✅ Global top 24 | ✅ + personal collection movers |
| Collection tracking | ❌ | ❌ | ✅ Section 14 |
| Card scanner | ❌ | ❌ | ✅ Section 15 |
| Auction house sold data | ✅ | ❌ | ⚠️ Out of scope initially |
| Free tier | ✅ Web | Planned | Planned (limited) |

---

## Strategic takeaway

**Position against 130point as:** *"130point tells you what one eBay search returned; we tell you what your card is worth across TCGplayer and eBay, split by finish, updated automatically."*

- **Win on:** sellers and shops who price daily (not occasional lookups).
- **Do not compete on:** auction-house sold data (Goldin/PWCC) in v1 — niche for graded high-end.
- **Conversion hook:** show a side-by-side demo where 130point's blended search misses a Reverse Holo premium that our finish row surfaces.

---

*Similarity: ★★★★★ (5/5) · Primary displacement target for seller research workflow*
