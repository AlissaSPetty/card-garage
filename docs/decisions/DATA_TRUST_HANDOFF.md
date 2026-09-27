# Data-Trust Audit Handoff (fix-#3 continuation + landing state)

> **Promoted to `docs/decisions/` on 2026-09-16** from the gitignored working note
> `TEMP_DATA_TRUST_HANDOFF.md` in the operator's local checkout, so the round-1
> data-trust audit's paper trail survives outside one machine. **Everything below
> this block is the original note, verbatim** — including its own "Status" line and
> the closing handoff caveat, both of which describe the *pre-promotion* state and
> are no longer true (the file IS committed now). It is **history, not a work
> queue**; `CLAUDE.md` wins on any disagreement. The round-2 audit that followed it
> (2026-09-16) is recorded in `docs/COMPLETED_FEATURES.md` and
> `docs/decisions/PRICECHARTING_FEASIBILITY_SPIKE.md` §8.6.

---

**Status: temporary working note, NOT committed (same convention as `TEMP_PROD_READINESS_HANDOFF.md`). Delete once the open items are done.**
Created 2026-08-24 by `card-garage-c8`; refreshed 2026-08-25T03:00Z after the #3-cleanup + drift-fix landing; refreshed 2026-08-25T04:40Z after two of the three #5 durability items shipped (asking-vs-market label + finish tri-sync parity test); refreshed 2026-08-26 after **the THIRD and final #5 item — the `tcgcsv_ingest_failed_groups` operator ack — shipped, applied to prod, and was browser-verified (origin/main HEAD `3fea64b`). ALL of #1, #2, #3-cleanup, and all three #5 items are now done; the ONLY remaining audit work is #3-throughput and #4.** This tells the next agent exactly what's shipped and what to do next on the **"Card Garage Data Trust" audit** (artifact: https://claude.ai/code/artifact/82296d84-0e33-4a93-8673-ae1ed7cbbb8a). Read this file first, then the artifact, then the CLAUDE.md rows it points to.

---

## One-paragraph context

The audit ranked 5 fixes. **#1 (stop asking-as-sold on deals/alerts), #2 (structurally-honest deals), the CLEANUP HALF of #3, and ALL THREE #5 durability gaps (asking-vs-market label, finish tri-sync parity test, and now the `tcgcsv_ingest_failed_groups` operator ack) are shipped and live on origin/main + applied to prod** — nothing is pending to land. What remains is forward work: the **throughput half of #3** and **#4 (portfolio truthful frame)**. Start at "NEXT WORK" below.

## Already shipped — do NOT redo
- **#1 / #2** — migrations `20261021000000` (real-sold-only gate on `market_deal_finder` + `due_sold_threshold_alerts()`, `is_real_sold_source()`) and `20261022000000` (linked-listing price + 30d freshness) + their TS consumers. On origin/main; applied to prod.
- **#3 cleanup half** — migration `20261025000000_cleanup_reaccumulated_ppt_comps_round3.sql`. Deletes ONLY gross `>8×` **self-consistent** PPT/observed name-collision residue; byte-identical selection to rounds 1–2 (`20261017000000`/`20261019000000`); self-selecting, data-only, no-op-safe. Committed `49b70d2`, on origin/main. Docs: CLAUDE.md sold-comps row + `docs/DATA_FLOWS.md` §2 both record rounds 2+3 (`631c229`).
  - **⚠️ CORRECTED SCOPE (important):** the artifact's *original* fix-#3 ask was to sweep the **4–8× / self-inconsistent-baseline** tail. That was WRONG and was deliberately narrowed. That tail is KEPT by invariant — deleting the Eevee-173 class ($59 on n=204 at 4.5×) is invisible harm, and a self-inconsistent baseline means TCGplayer is the suspect number, not PPT (Pikachu-Corocoro class). **A future round must NOT widen the `>8×` floor.**

---

## RECENTLY LANDED (do NOT redo — 2026-08-24)

Both migrations are applied to prod and on origin/main — nothing pending here anymore:
1. `20261025000000_cleanup_reaccumulated_ppt_comps_round3.sql` (round-3 cleanup) — applied to prod (rode the operator's combined `supabase db push`, no-op-safe). Committed `49b70d2`.
2. `20261026000000_due_sold_alerts_add_source_column.sql` (fixed a SECOND drift: an early 9-col form of `20261021000000` was already in prod history so editing `21` in place never re-applied → prod function was 9-col vs committed 10-col; DROP+CREATE 10-col, byte-identical to `21` §3) — applied; prod `due_sold_threshold_alerts()` is now 10-col, matching the committed shadow. Committed `e09a3b1`, pushed to origin.

origin/main HEAD `e09a3b1`, in sync. If you want the exact rows `25` deleted, read that push's `RAISE NOTICE` (0 = success). **Lesson for future migrations: never edit an already-applied migration in place — `supabase db push` skips versions already in history; ship a new migration instead.**

---

## RECENTLY LANDED (do NOT redo — 2026-08-25, #5 durability)

Both are FRONTEND/TEST changes (no migration, no `supabase db push`), committed + pushed to origin/main. HEAD is now `2008552`.

1. **#5 asking-vs-market label** — commit `7a1dd95`. Extends the honesty layer to the TCGplayer price: when the shown primary price fell back to `low`/`direct` (`market_cents` null → an *asking* listing price, not a market/sold-derived average), a subtle "Asking" pill renders beside it — in `CatalogGrid` (card+list) and `CardPricingPanel` (default Market tab only). New pure, dependency-free `listing-admin/src/tcgPriceBasis.ts` (`tcgPrimaryBasis()` mirrors `tcgPrimaryCents()`'s `market ?? low ?? direct`; `tcgPriceBasisBadge()` → "Asking" for low/direct, null otherwise) + Vitest. **Never shown for sealed or the legacy card-level fallback** (basis unknown → silence). Measured: only `low` ever surfaces (0.5% of singles); `direct` is always shadowed by `low`. **Browser-verified on prod** (card detail + `/search` card+list; positive + two negatives; the `tcgMode==="market"` gate hides it on the Low tab). CLAUDE.md "Catalog results grid" row updated.

2. **#5 finish tri-sync parity test** — commit `2008552`. Invariant #4's three copies (SQL `public.tcgplayer_active_finishes`, Edge `tcg_finish_scope.ts`, frontend `tcgFinishScope.ts`) now have automated equivalence coverage: one shared 36-case fixture matrix (`__tests__/fixtures/finishScopeCases.ts`) drives a pure Edge↔frontend test (`__tests__/listingPipeline/finishTriSync.test.ts`, 82 cases, root Jest) and a DB-backed SQL↔frontend test (`__tests__/integration/finishTriSync.integration.test.ts`, opt-in `RUN_DB_INTEGRATION_TESTS=1`). **Add new cases to the fixture matrix, not to one test.** The matrix caught a REAL drift and it was fixed in the same commit: a legacy `tcgplayer_price_cents` of `0` made Normal active in both TS copies while SQL read it as no signal — both TS copies now also require `!== 0`, matching SQL + the `parseUsdToCents()` >0 convention. **Behaviour-neutral on prod (0 rows had `tcgplayer_price_cents = 0`, measured read-only).** CLAUDE.md "Finish logic" row updated. **Residual (not blocking):** the SQL side of the 34 cross-comparisons is unrun (no local stack) — hand-simulated against the plpgsql; validate with `RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=… npm run test:integration` next time a local stack is up. A latent mixed-key-spelling-per-finish divergence exists but tcgcsv never emits it (one `subTypeName` per row) — unfixed, unfixtured by design.

---

## NEXT WORK (in priority order)

### #3 throughput half — move cards off `browse_estimate` onto PPT/qty_delta
Every card moved off asking shrinks the audit's root cause. **This is already tracked in `TEMP_PROD_READINESS_HANDOFF.md` — do not duplicate, continue it there:**
- **Item #2** — PPT sweep/tranche Stage 3 (raise sweep `daily_cap` past 8,000 toward the 20,000 ceiling, or lift hot_mover). **GATED on the 2026-08-26 recheck** (`stage2-recheck-reminder-20260826`, jobid 81, posts to Discord then self-unschedules). Only raise the cap if measured spend pegs near 8,000; if spend is still well under, the lever is another tranche/batch bump, NOT a cap raise. Keep total (hot+sweep) « 20,000; the 60 req/min limit is the other ceiling.
- **Item #3** — deal-crawl coverage (plateaued ~64%); cadence was raised `*/12→*/6` (`20261015000000`), watch `admin_deal_coverage.coverage_pct` climb; `*/6→*/4` is the next step if it still lags after ~1–2 weeks.
- Query prod via `supabase db query --linked "select ...;"` (authenticates itself, no key handling — see that file's "How to query prod").

### #4 — give the portfolio total a truthful frame  ·  effort: M  ·  product call  ·  ⏳ PARTLY DONE 2026-08-28 (2 of 3 options; NOT yet committed/pushed)
The valuation is `max(TCG, comp)` — biased UPWARD, reads as liquidation value but isn't (the confidence banner discloses it, but the hero number doesn't). Options: add a secondary "estimated sale value" that prefers sold comps; and/or cap asking-priced lines at TCG so a 4× asking outlier can't inflate the total; give graded slabs their own confidence signal instead of blanket "estimated". Files: `listing-admin/src/usePortfolioValuation.ts`, `collection/PortfolioHero.tsx`, `ValueConfidenceBanner`. No known correctness bug — this is honesty-of-framing.

**SHIPPED (working tree only, awaiting operator landing decision — do NOT push without approval):** operator picked **cap asking lines at TCG** + **graded slab confidence signal**; declined the secondary sale-value figure and a hero caption.
- **Asking cap:** new `blendUnitValueCents(tcg, sold, source)` in `usePortfolioValuation.ts` = `max(TCG, sold)` except an asking source (`browse_estimate`, via new `isAskingSource()` in `soldCompSource.ts`) is capped at TCG; real sold comps still exceed TCG; no-TCG → asking stands. Used in the singles/sealed line build. `combineUnitValueCents()` kept (graded raw-floor blend + `CatalogGrid` tiles stay uncapped, intentionally). **Mirrored in `supabase/functions/portfolio-snapshot/index.ts`** (added `source` to the `market_sold_comps` select + sync copies) so the daily snapshot == the live total; keep the copies in sync.
- **Graded confidence:** `PortfolioLine.gradedTrust {saleCount, updatedAt}` (set off the summary in the graded line build) drives a new graded branch in `collectionMetrics.confidenceBandFor()` → fresh + `>= GRADED_CONFIDENCE_MIN_SALES` (3) = **real**, old = **stale**, thin/raw-floor = **estimated** (was blanket "estimated"). `ValueConfidenceBanner` copy updated (asking-cap sentence + graded-sold in the "Real solds" note).
- **Tests:** `blendUnitValueCents` (6), `isAskingSource` (1), graded-band (4) — full listing-admin Vitest **802/58 green**, `tsc --noEmit` clean. Edge fn: `deno check` blocked by a pre-existing unrelated npm-dep resolution error (reproduces on untouched sibling fns); `deno lint` parses clean. CLAUDE.md "Portfolio valuation (POST-08)" row updated.
- **Landing caveats:** the asking cap **changes stored history going forward** (snapshot writer), not retroactively — past `portfolio_value_snapshots` rows keep their pre-cap totals, so the hero (live, capped) may sit slightly under the last snapshot point until the next daily run; acceptable, but note it. Browser pass NOT run.
- **Still open (declined, revisit only if asked):** secondary "estimated sale value" figure; hero-number caption.

### #5 — close the durability gaps  ·  effort: S–M each
- ✅ **DONE (2026-08-25, `2008552`) — Finish tri-sync parity test.** See "RECENTLY LANDED 2026-08-25" #2. Caught + fixed a real legacy-0 drift.
- ✅ **DONE + LIVE (2026-08-26, commit `6f52039` on origin/main, applied to prod via `supabase db push`) — `tcgcsv_ingest_failed_groups` operator ack.** Migration `20261027000000_tcgcsv_failed_groups_ack.sql`: four ack columns on the table, `acknowledge_failed_catalog_group()` / `unacknowledge_failed_catalog_group()` (operator-only definer RPCs, `authenticated` EXECUTE kept — invariant-#9 client surface), and a full restate of `run_data_health_digest()` so `catalog_failed_groups` counts **unacknowledged rows only** plus a new `catalog_failed_groups_acknowledged` metric. **Ack, NOT auto-age/auto-delete** — the ack is pinned to `last_error` and expires by itself when the error changes, so a benign failure is quieted but the group is never muted; the row stays listed, stays retryable, and a recovered-then-refailed group returns unacknowledged. AdminPage failed-groups panel gained an Ack column (Acknowledge / ✓ acknowledged + Un-ack) and its badge now shows the unacked count. Tests (ALL RUN GREEN against a local Supabase stack, 2026-08-26): `__tests__/integration/tcgcsvFailedGroupsAck.integration.test.ts` (11, opt-in — operator gate/pin/ingest-durability/panel read) + the psql companion `__tests__/integration/tcgcsvFailedGroupsAck.digest.sql` for the digest half (which no API role may execute — 5 scenarios all matched) + an **always-on CI unit test** `listing-admin/src/failedGroupAck.test.ts` (7) for the extracted pin predicate `listing-admin/src/failedGroupAck.ts` (shared by AdminPage + the integration test). Full suites green: root Jest 268/15, listing-admin tsc clean + Vitest 791/58. Digest body diffed vs `20261012000000` = exactly the 4 intended edits. Prod apply verified read-only 2026-08-26: `20261027000000` in the applied-migration history, all 4 ack columns + both RPCs present, grant posture correct (anon no EXECUTE / authenticated yes on the RPCs; digest still non-executable by authenticated). **ALL THREE #5 durability gaps are now closed and live.**
- ✅ **DONE (2026-08-25, `7a1dd95`) — asking-vs-market label on catalog prices that fall back to low/direct.** See "RECENTLY LANDED 2026-08-25" #1.

---

## GUARDRAILS (a future change must NOT undo)
- **Do NOT widen the `>8×` cleanup floor** or delete the 4–8× / self-inconsistent-baseline tail — kept by invariant (invisible harm). It's un-dimmed at read time when well-sampled (n≥30) and reviewable in `admin_sold_comp_outliers`.
- **Do NOT relabel `browse_estimate` (asking) as sold** — the honesty layer is the biggest trust asset. `is_real_sold_source()` (SQL) must stay in sync with `REAL_SOLD_SOURCES`/`isRealSoldSource()` in `soldCompSource.ts`.
- **Sold-comp single-writer invariant holds** — `market-sold-comps-queue-worker` is the only writer of `market_sold_comps` (invariant #1). Migration-borne one-off DELETE corrections are the sanctioned exception (precedents `20260702150000`/`20260720000000`/`20261017000000`/`20261019000000`/`20261025000000`).
- **Finish tri-sync (invariant #4) is now TEST-COVERED** — add new cases to the shared matrix `__tests__/fixtures/finishScopeCases.ts` (NOT to one test), keep the two TS copies byte-identical in logic, and don't reintroduce the fixed legacy-0 drift (a `tcgplayer_price_cents` of 0 is NOT a signal in any of the three copies). The SQL↔TS cross-comparison runs only over non-null `tcgplayer_prices_by_finish`; the null-raw branch is an intended per-side divergence, not a bug.
- **Don't relabel the TCG "Asking" (low/direct-fallback) badge as a market price**, and don't show it for sealed or the legacy card-level fallback — same honesty principle as the sold-side badge. `tcgPrimaryBasis()` must keep mirroring `tcgPrimaryCents()`'s `market ?? low ?? direct` order.
- **Never push to `main` or run `supabase db push` without explicit operator approval.**

## Pointers
- Artifact (the audit): https://claude.ai/code/artifact/82296d84-0e33-4a93-8673-ae1ed7cbbb8a
- CLAUDE.md rows: "Sold comps / queue / budget", "Deal finder", "Portfolio valuation (POST-08)", "Catalog results grid (shared tile renderer)" (the TCG "Asking" badge), "Finish logic (Normal/Holo/RH)" (the parity tests), "TCGplayer catalog sync" (the failed-groups item).
- `TEMP_PROD_READINESS_HANDOFF.md` — the throughput/monitoring/deal-coverage to-do tail (items #2/#3 above live there).
- `AGENT_STATUS.md` — workstreams `ppt-contamination-round3-cleanup`, `tcg-asking-vs-market-label`, `finish-tri-sync-parity-test`, and `tcgcsv-failed-groups-ack` (all done) have the full paper trail.
- `docs/COMPLETED_FEATURES.md` — committed record of the failed-groups ack (shipped → live on prod → browser-pass verified); use it if this uncommitted note is missing (see the handoff caveat below).
- origin/main HEAD after the failed-groups ack work: `3fea64b` (feature `6f52039` → live-on-prod docs `55d5725` → browser-pass record `3fea64b`).

---

## ⚠️ HANDOFF CAVEAT — this file is gitignored (not in the repo)

**No longer true as of the 2026-09-16 promotion** (see the block at the top): this copy lives at
`docs/decisions/DATA_TRUST_HANDOFF.md` and IS committed. The paragraph below is kept verbatim as
the original note's own words.

`TEMP_DATA_TRUST_HANDOFF.md` matches a `.gitignore` rule, so it exists ONLY in this working tree and is NOT committed/pushed. A next agent gets it **only if they work in this same local checkout**. A fresh clone, a different machine, or a cloud agent will NOT have it — hand them the file contents directly, or point them at the committed trail instead: `docs/COMPLETED_FEATURES.md` (done features), the `AGENT_STATUS.md` workstream blocks, the CLAUDE.md rows under "Pointers", and `TEMP_PROD_READINESS_HANDOFF.md` (also gitignored — same caveat) for the #3-throughput items. The remaining work (#3-throughput, #4) is all forward work with no dependency on this note.
