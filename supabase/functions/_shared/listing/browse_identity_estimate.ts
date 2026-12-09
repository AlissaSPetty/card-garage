/**
 * Listing-identity filter for the Browse sold-fallback asking-price estimate
 * (workstream `sold-listing-identity`, plan G1).
 *
 * `tryBrowseSoldFallback()` used to take the P25 over EVERY Browse result —
 * played copies, lots, fakes, the wrong variant. Each listing is now judged
 * with `listingMismatchReason()` using the same inputs as
 * `ingestBrowseListingsForFinish()`, and the estimate is computed over the
 * passing listings only.
 *
 * Outcomes (pure — the caller does the I/O):
 *   * `no_items`               — Browse returned nothing (unchanged path).
 *   * `sample_too_small`       — fewer than BROWSE_ESTIMATE_MIN_SAMPLE listings
 *                                AT ALL: refused on sample size whatever their
 *                                titles say, so it stays today's verified empty
 *                                (`browse_estimate_rejected`, counts toward
 *                                dormancy, not logged).
 *   * `identity_insufficient`  — enough listings, but fewer than the minimum
 *                                PASS the identity check. NOT a verified empty:
 *                                eBay has listings, they just aren't this card
 *                                in a usable condition. The caller bumps
 *                                last_checked_at only (no streak, no dormancy,
 *                                no last_verified_empty_at) and logs a guard
 *                                rejection with the reason histogram.
 *   * `ratio_rejected`         — passing sample is big enough but the P25 fails
 *                                the plausibility band (verified empty + log,
 *                                as before).
 *   * `accepted`               — store P25/min/max/sample of passing listings.
 *
 * No Deno deps — Jest-tested in __tests__/listingPipeline/browseIdentityEstimate.test.ts.
 */
import {
  BROWSE_ESTIMATE_MIN_SAMPLE,
  browseAskingEstimateCents,
  browseEstimateAcceptable,
} from "./browse_estimate_guard.ts";
import { listingMismatchReason } from "./deal_listing_identity.ts";

/** raw.reason on the not-a-verified-empty result. processSoldFinish keys on it. */
export const BROWSE_IDENTITY_INSUFFICIENT_REASON = "browse_identity_insufficient";

export type BrowseEstimateListing = {
  title?: string | null;
  priceCents: number;
};

export type BrowseEstimateIdentity = {
  cardName: string | null | undefined;
  cardSet: string | null | undefined;
  cardNumber: string | null | undefined;
  rarity?: string | null;
  isSealed: boolean;
};

export type BrowseIdentityJudgement = {
  nAll: number;
  nPass: number;
  /** Ascending prices of the passing listings. */
  passingPricesSorted: number[];
  /** Count per non-null mismatch reason. */
  reasonCounts: Record<string, number>;
};

export function judgeBrowseListingsForEstimate(
  listings: readonly BrowseEstimateListing[],
  identity: BrowseEstimateIdentity,
): BrowseIdentityJudgement {
  const cardName = (identity.cardName ?? "").trim();
  const cardSet = (identity.cardSet ?? "").trim();
  const cardNumber = (identity.cardNumber ?? "").trim();
  const reasonCounts: Record<string, number> = {};
  const passing: number[] = [];
  for (const l of listings) {
    const reason = listingMismatchReason({
      title: l.title ?? null,
      cardName,
      cardSet,
      cardNumber,
      rarity: identity.rarity ?? null,
      isSealed: identity.isSealed,
    });
    if (reason === null) passing.push(l.priceCents);
    else reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
  }
  return {
    nAll: listings.length,
    nPass: passing.length,
    passingPricesSorted: [...passing].sort((a, b) => a - b),
    reasonCounts,
  };
}

export type BrowseEstimateDecision =
  | { kind: "no_items" }
  | { kind: "sample_too_small"; nAll: number; estimateAllCents: number | null }
  | { kind: "identity_insufficient"; judgement: BrowseIdentityJudgement }
  | { kind: "ratio_rejected"; judgement: BrowseIdentityJudgement; estimateCents: number | null }
  | {
    kind: "accepted";
    judgement: BrowseIdentityJudgement;
    estimateCents: number;
    minCents: number;
    maxCents: number;
  };

export function decideBrowseEstimate(
  listings: readonly BrowseEstimateListing[],
  identity: BrowseEstimateIdentity,
  tcgCents: number | null,
): BrowseEstimateDecision {
  if (listings.length === 0) return { kind: "no_items" };
  if (listings.length < BROWSE_ESTIMATE_MIN_SAMPLE) {
    return {
      kind: "sample_too_small",
      nAll: listings.length,
      estimateAllCents: browseAskingEstimateCents(listings.map((l) => l.priceCents)),
    };
  }
  const judgement = judgeBrowseListingsForEstimate(listings, identity);
  if (judgement.nPass < BROWSE_ESTIMATE_MIN_SAMPLE) {
    return { kind: "identity_insufficient", judgement };
  }
  const estimate = browseAskingEstimateCents(judgement.passingPricesSorted);
  if (!browseEstimateAcceptable(estimate, judgement.nPass, tcgCents)) {
    return { kind: "ratio_rejected", judgement, estimateCents: estimate };
  }
  const p = judgement.passingPricesSorted;
  return {
    kind: "accepted",
    judgement,
    estimateCents: estimate!,
    minCents: p[0],
    maxCents: p[p.length - 1],
  };
}
