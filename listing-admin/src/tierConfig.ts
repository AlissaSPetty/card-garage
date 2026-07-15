/**
 * tierConfig.ts — MVP-03 single source of truth for tier → capability mapping
 * on the frontend. Server enforcement lives in migration 20260807000000
 * (current_user_tier() + BIN RLS + alert-cap trigger) and the
 * market-comps-card-fetch free-caller 403 — these helpers exist so the UI
 * never renders a surface the server would return empty/403 for.
 *
 * Fail-closed (MVP-03 business rule 3): anything unrecognized is "free".
 * Operator bypass (business rule 5) is the CALLER's job — combine with
 * useIsOperator, e.g. `tierAllowsBinComps(tier) || isOperator`.
 */

export type SubscriptionTier =
  | "free"
  | "collector_pro"
  | "seller_pro"
  | "collector_seller"
  | "shop";

const PAID_TIERS: ReadonlySet<string> = new Set([
  "collector_pro",
  "seller_pro",
  "collector_seller",
  "shop",
]);

export function normalizeTier(raw: unknown): SubscriptionTier {
  return typeof raw === "string" && PAID_TIERS.has(raw)
    ? (raw as SubscriptionTier)
    : "free";
}

export function isPaidTier(tier: SubscriptionTier): boolean {
  return tier !== "free";
}

/** eBay BIN / active-listing comps (card detail page). */
export function tierAllowsBinComps(tier: SubscriptionTier): boolean {
  return isPaidTier(tier);
}

/** Creating price alerts (sold-threshold, hot-mover, graded). */
export function tierAllowsAlerts(tier: SubscriptionTier): boolean {
  return isPaidTier(tier);
}

/** PriceHistoryChart on the card detail page (free = current price only). */
export function tierAllowsPriceHistory(tier: SubscriptionTier): boolean {
  return isPaidTier(tier);
}
