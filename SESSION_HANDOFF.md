# SESSION HANDOFF — tech-debt + PriceCharting spike + high-value backfill enqueuer (2026-08-30)

**Temporary working note, uncommitted. Delete once picked up.** Owner: card-garage lead session.
Run-mode: all Agent-Teams (a). Everything under DONE is **landed + prod-verified/pushed** unless noted.
Supersedes the prior handoff (sealed suppressions + enqueue backfill), all landed.

---

## One-paragraph context

Continuation of the data-trust / real-sold-coverage line. This session: (1) cleared the two parked
tech-debt items (digest disk-model recalibration; deal-cadence evaluation → no change); (2) measured the
prior session's 24-card enqueue drain (→ the structural real-sold floor, hard); (3) ran a **PriceCharting
feasibility spike** for a second real-sold source, incl. a validated head-to-head, and wrote a decision
doc — operator **deferred the $6/mo build**; (4) instead built the **zero-vendor fallback**: a standing
high-value backfill enqueuer, landed + prod-verified. Four DB migrations were pure SQL and two were
docs-only; **no TS changed all session** → tsc/vitest/jest untouched (last green: vitest 852/852, jest
282/282).

---

## DONE this session (landed + pushed + prod-verified)

Commits on `origin/main`: `ed9dce9` `a400aa7` (disk), `6c61009` (drain measurement),
`172b40d` (PriceCharting spike doc), `cc34297` `c47f629` (backfill enqueuer). Prod migrations applied:
`20261030000000`, `20261031000000`.

### 1. Digest disk-model recalibration → Pro  (`20261030000000`)
Full restate of `run_data_health_digest()` from `20261027000000` changing exactly one line:
`snapshot_size_warn_bytes` **400 MB → 2 GB** (the last 500 MB-era disk number in the digest; now a
"revisit the retention decision" prompt, not a disk-exhaustion alarm). Gotcha caught by local apply:
`2048*1024*1024` overflows int4 → written `2048::bigint*1024*1024`. Prod-verified (live constant reads
2 GB). Reindex guard (`20261014000000`) + retention windows (`20261016000000`) were already Pro-fixed.

### 2. Deal-crawl cadence — evaluated → NO CHANGE
The `*/12 → */6` bump (`20261015000000`) already broke the ~64% plateau: `deal_coverage_pct` climbed
64.0 → **76.3%** and is still rising ~1 pt/day, clear of the 55 WARN floor. `*/4` not warranted. No change.

### 3. Enqueue-drain measurement (closes prior workstream #3)
The prior 24-card enqueue drained + measured: all 28 finish-rows processed (0 errors) → **0 real-sold /
2 asking / 22 verified-empty.** Even the modern Prize Pack V/VMAX returned nothing from PPT. Hardest
evidence yet that the real-sold gap is a STRUCTURAL DATA FLOOR, not a throughput/query problem.

### 4. PriceCharting feasibility spike (doc: `docs/PRICECHARTING_FEASIBILITY_SPIKE.md`, committed)
A **spike only** — no build. Findings: PriceCharting is the one buildable second-sold source (eBay
Marketplace Insights is approval-gated; 130point has no clean API). **Validated head-to-head** — ~10/12 of
the PPT-empty tail are covered with real values, incl. every hard category (staff/prerelease/error/Worlds/
Professor-Program/crystal/event-exclusive). API is clean (penny units, token auth, 1/sec), returns current
aggregate values only (no sample/recency/history), and costs **$6/mo**. Design + the critical
plausibility-guard subtlety (PC values diverge 4–20× from TCG → must bypass the ratio guard) + a 7-step
build scope are all in the doc. **Operator deferred the $6/mo build for now** (chose the fallback below).

### 5. High-value backfill enqueuer — the zero-vendor fallback  (`20261031000000`)
Standing pg_cron enqueuer `market_sold_enqueue_high_value_backfill(5000, 100)` +
`sold-comps-enqueue-high-value-backfill` (every 6 h, **priority 45**) that walks the ~527-card ≥$50
uncomped backlog the movement-driven paths never reach — automates the manual `force_enqueue` toil (done
twice this session). **Churn-safe:** gates on `next_sold_refresh_at <= now()` (reuses the cold-tier 30 d
cadence — ≥$50 cards are dormancy-exempt, so a naive sweep would reintroduce empty-churn; do NOT drop the
gate). Prod-verified (ACL owner+service_role, invariant #9; cron active). **Idle today** (the manual
enqueues just cleared the backlog → all 527 are cold-tier scheduled due 08-31→09-21); **ramps tomorrow**
as cards come due. **Honest yield is low** (mostly asking + working sold-link + verified-empty; real comps
only for the PPT-covered minority) — maintenance automation, NOT a real-sold fix.

---

## NEXT — decisions & levers (nothing started; operator's call)

### The strategic real-sold lever — PriceCharting build (SPIKED, deferred, one decision away)
The spike proved it out; the build is parked ONLY on operator sign-off. To unblock: (1) green-light the
**$6/mo** subscription + get the API token (→ Vault); (2) confirm whether a sold-derived aggregate counts
as "real sold" (rec: yes, own "PriceCharting" badge/tier). Then it's the 7-step build in
`docs/PRICECHARTING_FEASIBILITY_SPIKE.md`. This is the only lever that RAISES the real-sold ceiling the
whole session kept hitting; the fallback (#5) only maintains coverage under that ceiling.

### Other open — operator ops, little code
- **eBay Marketplace Insights** (POST_LAUNCH_TODO #2) — the clean recent-sold API, external eBay approval,
  long lead. `marketplace_insights` stubbed in `soldCompSource.ts`.
- **Launch-blocker support** (`docs/legal/PRE_LAUNCH_TODO.md`) — the real gate to going live, almost
  entirely operator ops (legal entity/EIN, Stripe live-mode, Auth/SMTP/Resend config). Lead can audit
  repo-side + hand a crisp operator checklist.

### Deferred small bits (unchanged)
- **Number-format normalization** in the eBay sold-search query ("9/12" vs "009/012", "H1" vs "H01") — the
  documented residual from the qualifier fix; small, in-control, low ceiling.
- Sealed Tier 2/3 joke-listing candidates left priced by design (`pokemon_card_price_override` is the tool).
- ~6-8 modern-promo raw-match tweak.

---

## Watch / follow-ups from this session
- **Enqueuer first real run:** after ~08-31, check `cron.job_run_details` for
  `sold-comps-enqueue-high-value-backfill` and/or priority-45 rows in `market_sold_finish_queue`. Expect it
  to drain ~100/run and then idle. It should NEVER back the queue up (self-throttled) — if it does, the
  `next_sold_refresh_at` gate is being bypassed somewhere.
- **Digest disk WARN:** `tcgplayer_price_snapshots` is 146 MB / 2 GB threshold, ~2 MB/day → the WARN won't
  fire for years; the retention decision (`SNAPSHOT_RETENTION_DECISION.md`) is still open, just no longer
  clock-forced.

---

## Guardrails (do NOT undo)
- **Honesty layer is the biggest trust asset:** never present a `browse_estimate` (asking) as a sold price;
  never call a TCGplayer market price an eBay sale. A new source (PriceCharting, if built) gets its OWN
  honest badge + trust tier — do not fold it into "eBay sold".
- **The high-value backfill enqueuer's `next_sold_refresh_at <= now()` gate is load-bearing** — it is what
  stops the empty-result churn dormancy exists to kill (≥$50 cards are dormancy-exempt). Do not remove it.
- **Real-sold depth is a structural floor,** not a throughput/query problem. Don't "fix" it by loosening
  plausibility guards or rebuilding disappearance inference (deleted `20260928000000`, 149/150 wrong). The
  sanctioned fix is a new real-sold *source*.
- **Price/curation overrides** go in the `pokemon_card_price_override` table (data), never in ingest code or
  a one-time UPDATE (nightly re-clobber — invariant #5).
- **Digest changes are a FULL restate** of `run_data_health_digest()` from the current version, diffed to
  exactly the intended lines; watch int4 overflow past 2 GB (`::bigint`).
- **Sync obligations still standing:** `soldCompDrivesValue()` ↔ `blendUnitValueCents()`;
  `is_real_sold_source()` (SQL) ↔ `REAL_SOLD_SOURCES`/`isRealSoldSource()` (TS) — the enqueuer relies on the
  SQL copy; the finish tri-sync `tcgplayerActiveFinishes()` stays 3-way (SQL/Edge/FE).

---

## Test / commit state at handoff
- Zero TS changed → tsc/vitest/jest unaffected (last green: vitest 852/852, jest 282/282).
- Commits `ed9dce9` `a400aa7` `6c61009` `172b40d` `cc34297` `c47f629` all on `origin/main`.
- Prod migrations applied + verified: `20261030000000` (digest 2 GB), `20261031000000` (backfill enqueuer +
  cron).
- AGENT_STATUS: `disk-model-recalibration-pro`, `deal-cadence-evaluation`,
  `uncomped-highvalue-enqueue-backfill`, `high-value-backfill-enqueuer` = all **done**. No open workstreams.
- `docs/PRICECHARTING_FEASIBILITY_SPIKE.md` committed (GO, awaiting $6/mo + trust-model sign-off).
