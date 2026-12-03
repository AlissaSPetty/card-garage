# Launch-window price freeze

**Status: Shipped and production-verified 2026-09-22.** Branch `release-prices`, merged to
`main` (`d6d560d` new-release labelling, `e7235f6` gate unfreeze + freeze-recovery delta guard,
`7f2dbf1` delta-chip overflow). Migration `20261070000000` applied to production **before** the
Edge Function deploy, then `tcgcsv-catalog-retry-failed` triggered by hand.

| Item | What implements it |
|------|--------------------|
| Release-window relaxation of the plausibility gate | `tcgcsvGroupPricePlausibility({ inReleaseWindow })` + `resolveGroupReleaseDate()` + `isWithinReleaseWindow()` in `supabase/functions/_shared/listing/tcgcsv_product.ts`; wired in `pokemon-card-images-ingest/index.ts` |
| Freeze-recovery delta suppression | `supabase/migrations/20261070000000_catalog_freeze_recovery_delta_guard.sql` — `catalog_group_freeze_recovery` marker + restated `refresh_tcgplayer_price_deltas()`; the marker is written by `pokemon-card-images-ingest` on the success path |
| "New release" labelling | `listing-admin/src/tcgPriceBasis.ts` (`isNewReleaseDate`, `NEW_RELEASE_BADGE`, `tcgPriceBadge`) → `CatalogGrid`, `CardPricingPanel`, `LatestSetCarousel`; `collectionMetrics.tcgRestingBand()` → the `new-release` `ConfidenceBand` on `/collection` |
| Delta-chip overflow | `.db-card-price-main-row` wraps (`styles.css`) |

`CLAUDE.md` and the `docs/*.md` references are authoritative for how the system behaves today.
This file exists for the reasoning — in particular for the three fixes that were **measured and
rejected**, which are the obvious things a future reader would otherwise try.

---

## The symptom

The newest set showed roughly ten times the real price to every visitor, signed in or not.
`Mewtwo ex 157/128` read **$829.99** against a live TCGplayer market price of **$80.60**. Three
independent sources agreed on ~$80–85 (live tcgcsv $80.60, eBay asking median $82.99,
PriceCharting $85.00). A test collection valued at **$7,530.99** against **$348.54** at live
prices — **21.6× over, $7,182 phantom** — with 92 of its 101 holding rows in that one set.
Set-wide TCG/eBay ratios: Mew ex 158/128 11.3×, Mewtwo ex 157/128 10.0×, Pikachu ex 150/128
7.4×, Sylveon ex 153/128 7.8×. On sets more than two years old the median TCG/eBay ratio is
**0.85**.

The stored number was a **stale presale price**, not an inflated-but-real one.

## The root cause, and why it is a deadlock rather than a delay

`tcgcsvGroupPricePlausibility()` fails a group closed when more than 40% of its existing non-null
prices would be nulled, or shifted more than 50% relative, in one run. That is exactly the
signature of a real post-release price correction — so **the gate refuses hardest when the error
is largest**:

- ME05 (Pitch Black)'s correction was a **37% drop**, under the 50% bar. It slipped through and
  landed after four refused nights.
- `ME: 30th Celebration`'s was **~90%**. 153 of 202 products tripped the bar on *every* run, so
  it could never land at all.

There is no bypass knob, and `tcgcsv-catalog-retry-failed` re-runs the identical evaluation. The
group had been refused every night from its 2026-09-16 release until the fix on 2026-09-22.

Live failed groups on 2026-09-22: **24722** `ME: 30th Celebration` (153/202), **24837**
`Classic Collection` (29/30), **24461** `MEE: Mega Evolution Energies` (8/16), and **3087**
`McDonald's Promos 2016` — which fails on **`nulled` (7)**, not `shifted`, and is the benign
all-unpriced case the acknowledge path exists for.

## Why nothing alarmed

Four independent reasons, each worth keeping in view because each is a category of blindness
rather than a bug:

1. The digest's `catalog_failed_groups` WARN copy reads like a freshness note, not "the newest
   set shows 10× prices to every user".
2. **`snapshot_gap` is blind during a freeze.** The refusal `continue`s past the whole group
   upsert, so no snapshot is written and the stored price matches its own last snapshot
   perfectly. The metric that would have caught a drifting price cannot see a frozen one.
3. The `tcgPriceBasis` "Asking" pill fires only when `market_cents` is NULL — and a presale row
   **has** a `market_cents`.
4. For the same reason `ConfidenceBand` labelled these holdings **`market`**: the most-wrong
   number in the app was badged the most trustworthy.

## The fix

**Relax one bar, inside a window, and nothing else.** `inReleaseWindow` moves
`relChangeThreshold` from 0.5 to **0.95** for the 14 days after a set's release. The `nulled`
count, `maxImplausibleRatio` (40%) and `minImplausible` (4 rows) are untouched — and that
asymmetry is the entire safety argument. The bug class the gate exists for is a truncated or
empty `/prices` payload, which *nulls* every product, and `relChangeThreshold` does not reach the
`nulled` branch at all.

**0.95 is short of 1.0 on purpose.** A relative move of exactly 1.0 is "to zero" on the down
side, so both unit-shift bug classes survive the relaxation intact: a ÷100 bug is a **0.99**
relative move and a ×100 bug is **99.0**, both still counted. What stops being counted is only
the 50–95% band, which is the shape of a launch correction and nothing else's.

Measured against the live tcgcsv payloads and the prod stored prices:

| Group | at rel 0.5 | at rel 0.95 |
|-------|-----------|-------------|
| 24722 `ME: 30th Celebration` | 153/202 REFUSE | 25/202 pass |
| 24837 `Classic Collection` | 29/30 REFUSE | 10/30 pass |
| 24461 `MEE: Mega Evolution Energies` | REFUSE | REFUSE |
| 3087 `McDonald's Promos 2016` | REFUSE (`nulled`) | REFUSE (`nulled`) |

**The window is resolved through `set_release_date_override` first**, `group.publishedOn` only as
a fallback. That is not defensive coding: tcgcsv hands ~19 legacy/promo/catch-all groups a
**rolling** bogus recent `publishedOn` (they all read as *yesterday*), so a naive window would
park exactly those groups in a permanently relaxed gate — the one place the gate still has to be
strict. Measured 2026-09-22: **21 of 220 groups** in the raw window → **exactly 2** after
resolution, and those 2 are the ones that need it. The override map is consulted by **presence**,
so a row pinned to NULL means "no release date" and therefore "never in a window" — the same
FOUND contract as `apply_set_release_date_override()`. A failed override read **disables the
window for the whole run**: an empty map is the loose posture, not the strict one.

## The secondary problem: launch decay

Separate from the freeze, and much smaller. Measured off ME05 (Pitch Black):

| Days after release | Chase singles, vs settled price |
|---|---|
| 0 | ~2.5× |
| +5 | 1.31× |
| +21 | 1.27× |
| +30 | 1.20× |

Sealed is **1.01×** — a preorder booster box has a real MSRP-anchored market from day one, so
warning on sealed would be a false alarm, and every caller excludes it explicitly.

**`NEW_RELEASE_WINDOW_DAYS` = 30 is a starting point to re-measure, not a constant.**
`tcgplayer_price_snapshots` begins 2026-04-29, so this is **n=2 sets**. Re-measure once several
more launch windows are in the table.

The labelling built on it is **descriptive only**: `blendUnitValueCents()`,
`combineUnitValueCents()`, `gradedUnitValueCents()` and the `portfolio-snapshot` Edge mirror are
byte-identical, so the hero total still equals the daily snapshot. Launch-window lines stay in
the total — excluding them would show a collector who just opened a case $0 against their new
pulls (a worse lie) and would silently desync `/collection` from the Edge Function, which values
every line.

**2026-12-02 update — the sealed 1.01× figure above is superseded, not deleted.** The
new-release-cooling-off workstream re-measured on 2026-12-01 and found sealed at **1.5–1.8×** at
day 0, not 1.01× — this file's number was n=1 set (`ME: 30th Celebration`), measured *inside* the
launch-window price freeze this document describes, which held its presale price artificially
flat for days. It was never a representative decay curve. The full re-measurement, the new
`priceDiscoveryPhase()`/`priceDiscoveryBadge()` layer that replaced `NEW_RELEASE_WINDOW_DAYS` /
`isNewReleaseDate()` / `NEW_RELEASE_BADGE`, and the decision to include sealed (45-day window)
rather than exempt it, live in `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md`. This section's history
is left as written above — it explains why the freeze fix mattered at the time — but do not cite
its 1.01× figure as current.

---

## Measured and REJECTED

The most useful part of this file. Each of these is the obvious fix, and each was tried against
real data and abandoned for a reason that will not change.

### 1. Prefer sold comps over the TCG price during the launch window

**The idea.** If the TCGplayer price is a presale number, show the eBay sold comp instead.

**Why it fails: the comps on this set were worse.** PokemonPriceTracker ran **21.7× too high**
on it, and PriceCharting produced **928× outliers**. The launch window is precisely when a card
is thinly traded and every sold-price vendor is at its least reliable, so this swaps a
systematically-high number for a wildly-variable one and calls the result an improvement.

There is a second, structural reason it was a dead end here. PriceCharting's matcher
(`extractPriceChartingMatch()`) takes search hit #1 unverified and does not put the card number
in the query; **35.9% of cards (1,984) share a `pricecharting_id` with another card**, and 31
cards in this set all resolved to `Mew ex #158` ($129.99). Both of its supposed guardrails are
dead — `console_name_mismatch` fires *less* on bad rows than good (75% base rate = noise), and
`admin_pricecharting_source_comparison` self-joins on a pair a unique constraint forbids, so it
returns 0 rows forever and gives false assurance. That is its own open defect, not a lever this
change could pull.

### 2. Derive a settled price from snapshot history (a trailing minimum or median)

**The idea.** We keep daily price history; during a freeze, fall back to a trailing figure from
`tcgplayer_price_snapshots` instead of today's stored price.

**Why it fails: there is no good number in the history.** `Mewtwo ex 157/128`'s *entire* stored
history was **$1000 → $875 → $829.99**. A trailing minimum returns $829.99 — the same wrong
number — and a median returns $875, which is worse. The history of a frozen card is a history of
presale prices, because the freeze is exactly what stopped a real price from ever entering it.

This is the same blindness as reason (2) under "Why nothing alarmed": during a freeze the price
history is not a second opinion, it is a copy of the first one.

### 3. A gap-aware hot-mover alert rule ("suppress a delta that spans a snapshot gap > 48 h")

**The idea.** When the unfreeze lands, every stale price corrects at once and each correction
reads as a single overnight crash. A long gap since the last snapshot looks like it should
distinguish a recovery from a real move.

**Why it fails: no discriminating power.** Measured on prod (2026-09-21) against the 24 cards
actually in `dashboard_hot_movers`, matching each card's stored `max_abs` delta back to the
finish that produced it:

```
gap > 24h : 23 of 24      gap > 48h : 22 of 24      median gap : 577.5h
```

The cause is structural, not a calibration problem. `insert_tcgplayer_snapshots_if_changed()`
writes a snapshot **only when the price changed**, so the interval between a card's two newest
snapshots measures *how long the price sat still* — and a big mover is by construction a card
that had been sitting still. A 48 h rule would have suppressed **92% of legitimate hot-mover
entries**. This is the same no-information shape as the disappearance detector removed in
`20260928000000` (see `DISAPPEARANCE_DETECTION_REMOVAL.md`); do not re-propose it.

**What was built instead.** The freeze itself is what discriminates, and the only moment it is
knowable is inside the ingest run that recovers the group — the `tcgcsv_ingest_failed_groups` row
is DELETEd on success and catalog-finalize runs afterwards. So the ingest writes a
`catalog_group_freeze_recovery` marker at that instant, and `refresh_tcgplayer_price_deltas()`
NULLs a (card, finish) delta **only while its OLD snapshot predates `recovered_on` and its NEW
one does not** — exactly the one pair that straddles the freeze. Self-limiting, no time constant,
nothing to expire or un-suppress by hand. NULL rather than 0, and only the delta: the corrected
price is written and shown as normal, and what is withheld is only the overnight-move claim,
which we genuinely do not know.

**The marker table must never get a prune job.** Pruning would resurrect a suppressed delta on a
card whose price never changed again. It is upserted on `group_id` and therefore bounded by the
group count (~220) anyway.

A separate finding fell out of the same measurement and is **out of scope and still open**:
because snapshots are change-only, `tcgplayer_card_max_abs_price_delta_cents` has never been a
24-hour move, though `/alerts` and the tiles call it one.

---

## What happened when it landed

Sequencing was load-bearing and held: migration **first** (seeding the guard for the three
then-frozen groups), then the push and the Edge Function deploy. Deploy-then-migrate would have
run the first unfrozen ingest with no guard and sent ~232 phantom crashes into the Top-24
carousel.

`tcgcsv-catalog-retry-failed`, triggered by hand: **`retried 4, succeeded 2, stillFailing 2`**,
251 rows upserted — matching the pre-flight reconstruction exactly.

- `Mewtwo ex 157/128` **$829.99 → $80.60**, exactly the live tcgcsv market price.
- `Pikachu ex 150/128` **$850.00 → $108.07**.
- 24722 and 24837 passed and self-cleared from `tcgcsv_ingest_failed_groups`.
- **24461 and 3087 still refuse, both correctly** (see "Still open" below).

The delta guard was then proven on real data for the first time — the retry is a targeted ingest
and never reaches `finalize_listing_catalog_generation_bump`, so `refresh_tcgplayer_price_deltas()`
was called directly (idempotent, whole-catalog, exactly what runs nightly). Mewtwo ex's delta
went **4501 → NULL** where unguarded that pair (09-16 $829.99 → 09-22 $80.60) would have read
**−$749.39**. Scope was right in both directions: **175 of 191** frozen-set singles suppressed,
**29,668** other catalog deltas untouched, Hot 24 free of launch-window entries.

The **16 frozen-set cards that kept a delta are correct, not a gap** — all 16 are sub-99¢ (max
$0.88), so `insert_tcgplayer_snapshots_if_changed` skipped them (`20260913000000`) and no
post-recovery snapshot exists; their newest pair is (09-15, 09-16), both pre-freeze, so
`spans_freeze` is correctly false. They do display a stale delta that no longer matches their
price — a pre-existing interaction between the sub-99¢ snapshot exclusion and the delta column,
not caused by this change, and none can reach Hot 24 (largest is $18.39 against a Hot 24 floor of
~$1,300).

### What the browser pass caught that unit tests could not

The pill renders correctly everywhere it should and is correctly absent on older sets. But on
`Mewtwo ex 157/128` the **visual hierarchy was inverted**: the *correct* $85.00 sold comp rendered
struck through with a red ⚠ and "Low Confidence", while the *wrong* $829.99 rendered clean, large
and prominent with only a small "New release" tag. `sold_comp_ratio_ok()` gates on
[0.25, 4.0] × TCG, and 8500/82999 = 0.10 fails — so the app dimmed the true price and highlighted
the false one.

The unfreeze fixes this automatically and no extra work was needed: at the live TCG price of
$80.60 the ratio becomes 1.06, passes, and the comp un-dims. It is further evidence that the
unfreeze is the real fix and the label is only a mitigation.

---

## Still open

- **Group 24461 `MEE: Mega Evolution Energies` needs a follow-up that was not built.** It is an
  OLD group (`publishedOn` 2025-09-26) into which tcgcsv added 8 new "(30th Celebration)"
  energies on 2026-08-29, whose real drops are 96.9–99.0%. **No release-window rule can fix it**
  — covering it needs `rel >= 0.99`, which destroys unit-shift protection catalog-wide. The fix
  is a **product-age leg added as a UNION with the group leg** (product age *alone* would have
  missed the headline bug: 24722's worst offender is 107 days old) or a curated
  `pokemon_card_price_override` row.
- **Group 3087 stays refused and that is correct** — `nulled 7 / shifted 0`, the benign
  all-unpriced case the acknowledge path exists for.
- **A $50,000 joke listing the unfreeze exposed, deliberately not actioned.** `Mew - B/RGB`
  (product 717609) now reads **$50,000.00** with `market_cents` NULL and
  `low_cents == high_cents` — the exact single-listing/vanity-number signature `20261029000000`
  documents. Siblings `R/RGB` ($4,449) and `G/RGB` ($4,200) look plausible and each also carry a
  $50,000 `high`. It is a candidate for a `pokemon_card_price_override` suppress row, left to
  operator judgment: wrongly nulling a genuinely ultra-rare promo is invisible harm, and this is
  precisely the call that table exists for a person to make. Mitigating: the NULL `market_cents`
  fires the "Asking" pill and the set fires "New release", so the app already labels it twice.
- **Cleanup:** 5 polluted `portfolio_value_snapshots` rows dated ≥ 2026-09-17 (delete, do not
  recompute), plus ~208 PriceCharting comps and their cached mappings on the frozen sets.
- **The PriceCharting matcher defect** described under rejected option 1 is catalog-wide and
  untouched by this change.
- **The `/collection` confidence banner has never been seen in a browser** — it is
  `RequireSession`-gated and the browser pass was logged-out.
