# Removing disappearance-based observed-sales detection

**Status:** Shipped 2026-07-29 by migration `20260928000000_remove_disappearance_detection.sql`.
The detector, its calibration views, its cron job, its 17,134 inferred sale
events and the 763 sold comps priced off them are all gone. `qty_delta`
detection is untouched and is now the only method. This file exists because the
migration cites it and because the measurement below is the reason a plausible,
working-looking subsystem was deleted — future readers will otherwise rebuild it.

---

## What the detector did

`market_observed_detect_disappearances()` ran every 30 minutes. For each card
with two BIN crawl passes less than 14 days apart, it compared the listings seen
in the older pass against the newer one. Any eBay item present in the first and
absent from the second was recorded in `market_observed_sales` as a sale, at its
last observed price, with a confidence of 0.50–0.90 assembled from three
heuristics (seen in ≥2 observations, price near the card's reference, the newer
pass not near the truncation cap).

It was the source of **99.6%** of all observed sales, and observed sat FIRST in
the sold-comp fallback chain — ahead of PokemonPriceTracker and the Browse
asking-price estimate — so wherever it had ≥3 events it set the card's price.

## The measurement

Run 2026-07-29 against the eBay production Browse API, by a one-off CLI
(`listing-pipeline/cli/sample-disappearance-precision.ts`, deleted with the
feature). It reconstructed the detector's own pass comparison, sampled 150
listings it had recorded as sold, and called `getItem` on each.

```
group         n      live     ended    error
disappeared   150    99.3%    0.7%     0
survived      150    99.3%    0.7%     0     <- control
```

**149 of 150 "sold" listings were still for sale.** In stock, positive
quantity, no end date, real prices.

Three things make this decisive rather than suggestive:

1. **The control group.** 150 listings that *survived* into the latest pass were
   checked identically and came back at the same 99.3% live. The two groups were
   statistically indistinguishable — the detector had no discriminating power at
   all, not merely poor precision.
2. **The probe could detect an ending.** Deliberately bogus item ids returned 404
   in the same run. The absence of ended listings was a finding, not a blind spot.
3. **`getItem` understates the problem, never overstates it.** A 404 means ended,
   not sold — expired and cancelled listings look identical. So the true
   false-positive rate is *at least* the still-live rate.

## Why it cannot be fixed

eBay's Browse **search does not return a stable result set**. Ask the same query
twelve days apart and a different slice of the live listings comes back. The
detector read "absent from this pass's search results" as "this listing ended",
and that inference simply does not hold.

Two repairs were considered and both fail:

- **Truncation (the 25-listing-per-card cap).** Real but insufficient on its own:
  cards *under* the cap, where a listing cannot be pushed out by ranking, still
  disappeared at 48.6% (vs 61.3% for capped cards). Raising the cap costs disk
  and does not address the residual.
- **Relisting under a new item id.** Tested by price fingerprinting and **not
  supported** — the result inverted against its control (surviving listings had a
  same-price newcomer 25.9% of the time vs 14.0% for disappeared ones). It is
  also undecidable from stored data: observations keep no title, seller or
  condition, so nothing survives an item-id change.

There is no confidence formula that rescues a signal carrying no information.
The `observed_calibration_ready` digest WARN asked for the 0.5–0.9 formula and
the 0.60 cutoff to be re-derived against `qty_delta` ground truth; that WARN was
removed rather than satisfied, because it was asking for noise to be sorted into
confident noise and less-confident noise. (Consistent with this, the calibration
bands were **non-monotonic** — 0.60–0.69 scored worse than 0.50–0.59 on every
measure — which is what a formula ranking nothing looks like.)

## What survives, and why it is different

`qty_delta`, produced by `market-observed-qty-poll`. It takes a **known item id**
and reads `estimatedSoldQuantity` off it several times a day. When that number
goes up, a unit sold. No search, no list comparison, nothing for eBay's ranking
to perturb. Confidence 0.98–1.0, and earned.

It is rare — **86 lifetime events** at removal.

> **Followed up 2026-07-30 (migration `20260930010000`), and two claims in the
> paragraph that used to sit here were wrong.** They are kept below, struck
> through, because they are the kind of plausible-sounding assumption this
> whole document exists to warn about.
>
> ~~"The poll runs at roughly 20% of its daily `getItem` budget."~~ It runs at
> **240/400 (60%)** and is the budget's only consumer. Headroom is 160
> calls/day, not ~320. Budget was never the constraint.
>
> ~~"`qty_delta` can only ever see multi-quantity sellers."~~ **70 of the 89
> productive listings on record were single-quantity by their last reading.**
> Multi-quantity listings were 21.3% of productive listings against a 24.0%
> base rate — no association at all. The mechanism: `available_quantity` is
> *remaining* quantity, so a listing that started at 5 and sold down to 1 reads
> as single-quantity. The target ordering had been sorting multi-quantity
> first on the strength of this belief, systematically demoting the sellers who
> had sold the most.
>
> The real constraint was Tier R supply — a 68-listing eligible pool, because
> the tier required BIN-crawl presence within 7 days while the crawl takes ~12
> days per pass. **1,320 of the 1,590 listings it excluded (83%) were excluded
> only because their card had not been re-crawled**, which says nothing about
> the listing; the remaining 17% rested on absence-from-a-crawl-pass, i.e. the
> very inference this document exists to reject. Liveness now comes from
> getItem's own 404/410 (`market_listing_qty_ended`). Pool 68 → 1,658.
>
> Note the shape of the error: a proxy signal was trusted because it was
> cheap and sounded mechanical, and nobody measured what it actually excluded.
> That is the same failure as the detector itself, at 1/100th the cost.

**Do not "restore coverage" by reviving disappearance.** The 17,134 events it
produced were volume, not data.

## Blast radius at removal

| | |
|---|---|
| `market_observed_sales` rows deleted | 17,134 of 17,220 (86 `qty_delta` kept) |
| `market_sold_comps` with `source='observed'` | 782 — **19** had `qty_delta` support and were kept, **763** deleted |
| Share of all priced comps affected | 763 of 8,086 (**9.4%**) |

Deleted comps take their `market_sold_comp_snapshots` rows with them, so
`card_price_history` stops forward-filling a price derived from a sale that never
happened. The background sweep re-enqueues those cards and the worker falls
through its normal chain (PPT, then Browse estimate) on the next pass — the same
path a card with no observed data already took.

## Second-order consequences

- **Observation retention dropped 16 days → 9.** The 16-day window existed for
  the detector's 14-day pairing requirement plus cron slip. The only remaining
  reader is `market_observed_qty_poll_targets()`, whose every tier looks back
  7 days. This releases roughly a third of `market_rss_active_observations`.
- **The "never dedupe observations" rule is now far less load-bearing.** It
  existed because a still-listed item that stopped being re-recorded would
  manufacture a false sale. With no disappearance detector there is no such
  inference — but the rule is *not* repealed here, because the qty poll still
  needs recent presence to pick targets. Narrowing that further is a separate,
  deliberate change.
- **The ~12-day full-crawl pass vs 14-day pairing margin no longer matters.**
  Slowing the BIN crawl to save disk used to break observed sales. It no longer
  does, which reopens crawl cadence as a disk lever.
