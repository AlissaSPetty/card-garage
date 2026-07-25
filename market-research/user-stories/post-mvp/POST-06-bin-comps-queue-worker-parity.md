# POST-06 — BIN Comps Queue Worker Parity

| Field | Value |
|-------|-------|
| **Story ID** | POST-06 |
| **Priority** | Post-MVP #6 (P4) |
| **Estimate** | **L — 4–6 engineering weeks** |
| **Difficulty** | 5.0 / 10 |
| **Depends on** | 00-FOUNDATION sold queue (pattern clone), MVP-03 BIN gating |
| **Displaces** | Tier-1 **G5 BIN gap** across all competitors |

---

## User Story

**As a** Seller Pro arbitrage seller,  
**I want** eBay BIN (active listing) floor prices per finish refreshed automatically for Hot 24 cards,  
**So that** I can list above the sold average but below the BIN floor without manual eBay searches.

**As an** operator,  
**I want** BIN ingest to use the same queue + budget + single-writer pattern as sold comps,  
**So that** we don't duplicate conflicting writes or blow Browse API quotas.

---

## Existing Repo Assets

| Asset | Path |
|-------|------|
| Sold queue architecture | `.cursor/rules/ebay-sold-comps.mdc`, migrations `20260512010000_sold_comps_queue.sql` |
| BIN architecture | `docs/DATA_FLOWS.md` §3 — **read this before starting: BIN is currently, deliberately, not queue-ified** |
| On-demand BIN | `market-comps-card-fetch`, `CardDetailPage.tsx` |
| Scheduled batch | `market-comps-scheduled-ingest` |
| Shared ingest | `_shared/listing/market_comps_ingest_card.ts` |
| Tables | `market_rss_cards`, `market_rss_active_observations` |

---

## Scope

**In:** Mirror sold architecture: `market_bin_finish_queue`, `ebay_browse_budget`, dequeue worker edge fn, hot-mover enqueue SQL, single-writer invariant, pg_cron schedules; card detail reads DB only (retire or fallback on-demand fetch for hot cards); three-row display TCGplayer | sold | BIN per finish.

**Out:** User-triggered BIN refresh; international BIN; auction-style listings.

---

## Acceptance Criteria

1. Only `market-bin-comps-queue-worker` writes BIN observation tables (CI grep guard).
2. Hot 24 cards receive BIN refresh within 24h window analogous to sold.
3. `consume_browse_call()` token bucket prevents quota overrun — returns graceful skip.
4. Card detail shows BIN from DB for Pro users without calling card-fetch on every mount (cache hit).
5. On-demand card-fetch remains fallback for non-hot cards until enqueued.

---

## Business Rules

1. **Single-writer** for BIN tables — same discipline as sold.
2. Hot-mover gating matches sold (`dashboard_hot_movers`).
3. Browse API OAuth/app credentials from existing eBay env vars.
4. Do not increase sold Finding budget when adding Browse budget — separate tables.
5. Snapshot semantics for BIN if historical BIN charts requested later.

---

## Technical Notes

**Blocked on an architecture re-decision (noted 2026-07-25).** The `bin-comps-streamlining` plan this story referenced was deleted as superseded: `market-comps-card-fetch` is now a deliberate demand-triggered path, and BIN rows are free product data (`20260811000000`) because they are the eBay Partner Network affiliate surface. Deleting that function — as this story assumes — would remove the affiliate surface. Re-decide that posture before implementing. Expected new migration suite mirroring `20260512010000` + `20260512000000` patterns for Browse.

Update `.cursor/rules/` — add `ebay-bin-comps.mdc` per AGENTS.md maintenance policy.

---

## Questions

1. Deprecate `market-comps-card-fetch` entirely after parity?
2. Weekly full-catalog BIN batch vs hot-only — business plan says weekly full; confirm budget math.
3. BIN average vs lowest BIN — current card detail behavior?

---

## Time: 20–30d (4–6w)
