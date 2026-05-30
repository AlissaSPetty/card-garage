# MVP-06 — Data Freshness & Trust Signals

| Field | Value |
|-------|-------|
| **Story ID** | MVP-06 |
| **Priority** | P0 — Trust |
| **Estimate** | **S — 2–3 engineering days** |
| **Depends on** | 00-FOUNDATION |
| **Blocks** | SEO pages (POST-03), seller conversion |
| **Displaces** | PriceCharting staleness, 130point manual recency |

---

## User Story

**As a** seller making a pricing decision,  
**I want to** see when sold comps were last checked, how many eBay sales were averaged, and whether data refreshed automatically,  
**So that** I trust the numbers more than a stale PriceCharting aggregate or a one-off 130point search I ran yesterday.

**As a** free-tier browser,  
**I want** transparent source attribution (TCGplayer vs eBay sold vs eBay BIN),  
**So that** I understand this is multi-source research, not a single marketplace quote.

---

## Competitive Context

Synthesis **P1 SEO** requires `updated_at`, `sample_size`, source labels on public pages. MVP must establish these patterns on authenticated card detail + dashboard first.

**Key semantic (from ebay-sold-comps.mdc):** `market_sold_comps.updated_at` = "last checked" (always bumped); value may be unchanged.

---

## Existing Repo Assets

| Asset | Reuse |
|-------|-------|
| Relative time formatter | `CardDetailPage.tsx` `formatRelativeAgo` |
| Dashboard "Xm ago" tick | `PokemonDashboard.tsx` `setCompsTimeTick` interval |
| Sold as-of | Card detail `max(updated_at)` across finishes |
| Catalog status | `listingCatalogStatus.ts`, `listing_catalog_meta` Realtime |

---

## Scope

### In scope

- Card detail header: **"Sold as of {relative}"** (exists — enhance with sample_size sum or per-row)
- Per finish row: `sample_size` visible, `updated_at` relative
- Footer/help: "Prices refresh automatically for Hot 24 cards every 24h; no manual refresh needed"
- Dashboard catalog banner: "Catalog generation {N} · ingest {running|idle}" — polish existing
- Global staleness warning if `updated_at > 7 days` for viewed card (non-hot): "Not in Hot 24 — sold data may be older"
- Source labels: icons or text **TCGplayer Market**, **eBay Sold (avg)**, **eBay BIN (low avg)**

### Out of scope

- User-triggered refresh button (forbidden by architecture)
- Exposing queue depth to end users
- SLA guarantees

---

## Acceptance Criteria

### AC-1: Sample size visible

- **Given** sold comp with sample_size = 12  
- **When** viewing finish row  
- **Then** label reads "12 sold" or "n=12" near price.

### AC-2: Last checked

- **Given** updated_at 45 minutes ago  
- **When** viewing row  
- **Then** shows "45m ago" and updates on interval without refetch.

### AC-3: Staleness hint

- **Given** card not in hot movers and sold updated_at > 7 days  
- **When** viewing card detail  
- **Then** info banner explains refresh priority (not a bug).

### AC-4: Realtime update label

- **Given** Realtime UPDATE on sold comp  
- **When** row highlights (existing 3s highlight)  
- **Then** relative timestamp updates to "just now".

---

## Business Rules

1. Never imply user action triggers refresh.
2. **Hot 24 cards** should show sold updated_at generally < 48h in healthy ops — monitor via MVP-07 not user UI.
3. BIN comps show separate `updated_at` — weekly cadence until POST-06.
4. Attribution must not violate eBay/TCGplayer trademark guidelines — use "eBay sold listings (aggregated)" phrasing.

---

## Technical Notes

Files: `CardDetailPage.tsx`, `PokemonDashboard.tsx`, optional `CompSourceLabel.tsx`.

No migration required unless adding `last_catalog_sync` to public view (already on meta table).

---

## Questions & Follow-ups

1. **Show Finding API budget status to users?** No — ops only (MVP-07).
2. **7-day staleness threshold configurable?** Env `VITE_STALE_SOLD_DAYS=7`.
3. **TCGplayer "as of" from card row updated_at or snapshot?** Use catalog `updated_at` or nightly generation timestamp.

---

## Definition of Done

- [ ] sample_size on all sold rows (detail + dashboard expand)
- [ ] Staleness banner logic tested with mocked dates
- [ ] Source labels consistent across pages
- [ ] Copy reviewed for no "Refresh" button implication

---

## Time Breakdown

| Task | Hours |
|------|-------|
| Row metadata UI | 4–6 |
| Staleness banner logic | 3–4 |
| Dashboard polish + catalog banner | 3–4 |
| **Total** | **10–14h (~2–3d)** |
