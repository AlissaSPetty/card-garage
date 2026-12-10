# sealed-unit-identity — plan v1 (lead's proposal, for review)

Worktree: /Users/alissa/Projects/card-garage/.worktrees/sealed-unit-identity (branch off main @ eb89ddf; only an AGENT_STATUS commit so far).
Measurement (IC, read-only, 147 Browse searches): /tmp/sui/ — impact_summary.txt, transitions.txt, observed_summary.txt, catalog_counts.json, unit_class.mjs (v4 classifier), holdout_score_v4.txt, browse_out.json.
Context: #138 (sold-listing-identity) shipped listingMismatchReason() on the sold Browse P25 (passing-only; n_all>=5 & n_pass<5 → browse_identity_insufficient = keep last-known-good, no dormancy), on qty-poll titles (flag sales, never drop) and on active observations. Plan record: docs/decisions/SOLD_LISTING_IDENTITY_PLAN.md (on main).

## Findings (lead spot-checked)
- Sealed catalog (blank card_number, rarity null, not code cards): single 2,297 (301 BE comps), case 284 (85 BE / 2 obs), display 93 (17 BE), set_of_n `[Set|Bundle of N]` 260 (181 BE / 2 obs), retail_multi 59. ebaySealedSearchQuery strips brackets, so set_of_n is searched as ONE unit.
- Unit-class disagreement among today's PASSING listings: case 10–30% (66% where no TCG price), display 27–50%, set_of_n 58–93%, single 5–10% (<$500), 28% ($500+).
- Stored browse_estimate comps < 0.5x TCG: case 29/69, display 10/16, set_of_n 72/147, single 41/196.
- Observed: Pitch Black / Perfect Order "Booster Bundle Case" sales at $19.99–$34.99 vs ~$886–920 TCG (single bundles). set_of_n 15/31 sales < 0.65x TCG; single 30/139 sales > 2.5x TCG (displays under single products).
- Acrylic: of 110 "acrylic" titles, 62 = single box under a Case product, ~30 = protector alone, 10 = correct unit. "case fresh"/"from a case" pass today and mislead toward case. 148 accessory listings (protector/EMPTY/no packs) PASS today.
- Current `lot` rule rejects genuine cases ("... 6 Box ... LOT X6 FULL CASE").
- Classifier v4: 0.92 accuracy on a 60-title blind holdout; multi recall 0.20 (pack counts) is the weak spot.

## Proposed design
D1 New reasons, SEALED only (blank number + rarity null + not code card — tighter than isSealedProduct; numberless singles excluded):
  - `accessory` — protector/acrylic/magnetic case ALONE, EMPTY box, "no packs", "case for/fits", 3D printed. Replaces `acrylic`/`magnet` in FAKE_ALWAYS for sealed (singles keep them in fake).
  - `unit_mismatch` — title unit class (after stripping acrylic/magnetic/protective-case phrases, "case fresh", "from a case", "w/ case", "case break/file", "showcase") not in the accepted set for the catalog class:
      single → {single}; display → {display, display_case, multi}; case → {case, display_case}; set_of_n → {multi}; retail_multi → {single, multi}.
  - Order: graded → language → accessory → fake → lot → unit_mismatch → (existing number/variant/played rules).
  - `lot` exemption: for CASE-class catalog products, lot/quantity words don't fire when the title also classifies as `case`.
D2 Classifier ships as a pure module (`sealed_unit_class.ts`) with the labelled 139 + 60 holdout titles as Jest fixtures; multi detection only REQUIRED for set_of_n (accept-side), never used to reject a single-unit product alone (low recall → can't cause false rejects there… it can only cause misses).
D3 set_of_n eBay query: keep bracket-stripping (sellers rarely write "[Set of 2]") — the unit rule then admits only multi titles; with multi recall 0.20 most set_of_n comps go identity_insufficient. Alternative: exclude set_of_n from browse_estimate entirely (no Browse proxy for N-packs).
D4 Known-bad stored comps: G1 keeps last-known-good on identity_insufficient, which would freeze the ~110+ unit-contaminated browse_estimate comps (<0.5x TCG). Proposal: in processSoldFinish (worker = sole writer, invariant #1), when a Browse result is identity_insufficient AND the stored comp's source is `browse_estimate`, CLEAR the stored value (average/min/max → null, sample 0) without bumping the empty streak or last_verified_empty_at — the stored value came from the very estimator we now know is contaminated. Comps from observed/pricecharting are never cleared by this path.
D5 Observed: no new getItem spend beyond the existing machinery — the qty poll judges live with the new rule from deploy; past sealed sales re-judged with the existing backfill CLI restricted to sealed item ids (~200 items ≈ 200 getItem calls, operator-gated). Add `listing_title text` to market_listing_qty_observations + market_observed_sales going forward so future rule changes re-judge from stored titles with zero calls.
D6 Out of scope (follow-ups): product-TYPE mismatch within sealed (ETB case vs Booster Box case, Build & Battle vs booster, Sleeved Booster Case vs Booster Box Case); pack-count check (144 sleeved); numberless cards on the sealed branch (partially addressed by D1's tighter sealed test? — decide).

## Decision gates (lead recommendation)
G1 Reason names/ordering as D1 — recommend yes.
G2 set_of_n: keep stripped query + unit rule (D3) vs stop browse-estimating set_of_n — recommend STOP browse-estimating set_of_n (multi recall too low to produce a trustworthy P25; 72/147 already <0.5x).
G3 Clear known-contaminated browse_estimate comps via the worker (D4) — recommend yes.
G4 Store listing_title on qty observations + observed sales (D5) — recommend yes.
G5 Past sealed observed sales backfill (~200 getItem) — recommend yes, operator-gated.


## v2 (after Fable review round 1 — lead verified the cited claims: BIN selects omit rarity; empty_placeholders counts sample 0; is_real_sold_source excludes browse_estimate)
D1 (amended): tight sealed test = blank number + rarity null + not code card. PREREQUISITE: add `rarity` to the pokemon_card_images selects in market-comps-ingest (~L232) and market-comps-card-fetch (~L222) so every path computes the same class (no cross-path flips; #138 behaviour for numberless singles is otherwise unchanged — they stay on the existing isSealed branch of the old rules and simply never get unit/accessory rules). Lot exemption extended: CASE products when title classifies case; SET_OF_N when title classifies multi. Accept sets: single→{single}; display→{display, display_case, multi}; case→{case, display_case} PLUS `display` when catalog name matches /booster bundle case/i; set_of_n→{multi}; retail_multi→{single, multi} (ratio band still guards single-under-N-pack). display catalog: a display_case title WITH a case quantity is `case` → rejected; verify on the 73 display_case titles in the fixture set.
D2: unchanged (bias toward reject is right; misses are the expensive side). Relabel the 2 dubious holdout labels (incl. #10 "x24 … Sealed Case" = case) before freezing fixtures.
D3/G2 (amended): stop Browse for set_of_n WITHOUT touching market_sold_source_available()/the SQL trigger or any enqueuer: processSoldFinish returns skippedReason "set_of_n_no_browse_proxy" after observed + PriceCharting miss (worker deletes the queue row; sealed enqueuer's 7-day dedupe bounds churn). Derived unit×N comp = follow-up.
D4/G3 (replaced): NO worker-side clear in general. One-shot cleanup MIGRATION deletes market_sold_comps rows with source='browse_estimate' for tight-sealed case/display/set_of_n products (precedent: 20261079000000, 20261017000000 cleanups). Blast radius display-only (is_real_sold_source excludes browse_estimate from deals/alerts; portfolio excludes it). Snapshots kept. The hourly sealed sweep re-derives under the new rule. G1's "never clears" is thereby amended ONLY by this one-off; record it in SOLD_LISTING_IDENTITY_PLAN.md + docs. No standing worker clear.
D5/G4: agree as written (listing_title on qty observations + observed sales).
G5: backfill CLI gains --sealed-only; ~200 getItem, operator-gated.
D6: agree; Booster Bundle Case moved into D1.
Deal finder: new reasons mostly hide false sealed deals; CardDetailPage BIN panel loses flagged rows (intended).

## v3 FINAL (lead + Fable reviewer agree, round 2)
All v2 items stand, with two changes:
D3/G2: set_of_n → after observed + PriceCharting miss, tryBrowseSoldFallback returns a VERIFIED EMPTY (sampleSize 0, raw.reason "browse_set_of_n_unservable"), NOT a skippedReason (a skip exits before the pokemon_card_market_refresh upsert, so the sealed enqueuer would re-enqueue all 260 every hour). Verified empty → streak increments → sealed parks dormant after 3 passes (invariant #5's bounding mechanism). Observed/PC hits still reset it. No trigger/enqueuer changes.
D4/G3: the one-shot cleanup migration ALSO deletes the matching source='browse_estimate' market_sold_comp_snapshots for the same products (both precedents did; otherwise card_price_history keeps the contaminated values). Migration header states it is an operator cleanup migration, the established exception to invariant #1 (precedents 20261079000000:313-324, 20261017000000:100-112). Snapshot FK is on delete set null; Realtime emits DELETE; no refresh-state dependency.
Notes: two selects suffice for rarity (market-comps-scheduled-ingest delegates to market-comps-ingest).

## v4 (independent verification by a third reviewer, sonnet — verdict "sound with changes"; lead verified each)
V1 Portfolio disclosure: blendUnitValueCents (listing-admin/src/usePortfolioValuation.ts:249-258) only caps a browse_estimate at TCG; with NO TCG baseline the comp stands uncapped. The D4 cleanup therefore turns ~17 no-TCG Case/Display portfolio lines from a (likely contaminated) value into "no value". Accepted as correct; state it in the migration header + COMPLETED_FEATURES.
V2 Fixtures: relabel holdout #10 ("Temporal Forces Sleeved Booster Packs x24 Sealed Case" → case) and the other dubious label, re-score, and report the corrected precision/recall BEFORE freezing Jest fixtures. The 0.917 / multi R 0.20 figures were measured against a known-wrong label.
V3 Catalog unit class is derived INSIDE the rule from cardName (+ rarity, already an input) — no new ListingIdentityInput field, so no new cross-path drift beyond the rarity prerequisite. Build it on the existing sealedScope() (pokemon_price_charting.ts:539: case/display/set of N/bundle of N, codeCard) — refine its `multi` into case / display / set_of_n rather than writing a second catalog classifier; "not code card" = sealedScope().codeCard.
V4 Clarify: Case/Display products are excluded from the user-facing sealed grid by sealed_product_excluded() (20261003000000); the visible effect is on card detail / deals / public pages, not the dashboard grid.
V5 Ordering: split into TWO migrations — (a) schema (listing_title columns etc.) applied BEFORE the Edge deploy; (b) the D4 cleanup DELETE applied AFTER the Edge deploy, so post-cutover browse_estimate rows under the new rule are not deleted.

## v5 FINAL (lead + sonnet verifier agree; supersedes v4's V2)
V2 (corrected): holdout #10 "Temporal Forces Sleeved Booster Packs x24 Sealed Case" ($312.41 vs catalog Sleeved Booster Case TCG $1,334.98 = 144 packs; $13/pack) is 24 packs — the original label `multi` is CORRECT; both earlier reviewers' "relabel to case" was wrong. Labels and the 0.917 / multi-R 0.20 holdout figures stand. The classifier's `case` there is a real miss → new rule, MAGNITUDE-AWARE: an explicit pack/box count ("N packs", "packs xN", "N ct", "N boxes") forces `multi` only when N is LESS than the catalog product's expected unit count, taken from a small known-size table keyed by product family (e.g. Sleeved Booster Case 144 packs; Booster Box 36 packs; Booster Box Case 6 boxes; ETB Case 10 ETBs; Booster Bundle 6 packs; Mini Tin Display 10 tins — IC confirms each from TCGplayer names/prices). Unknown family → no override (ratio band remains the backstop). Fixtures pin #10 = multi and holdout #13 "144 Fusion Strike Sleeved Pokemon Booster Pack Case" = case.
