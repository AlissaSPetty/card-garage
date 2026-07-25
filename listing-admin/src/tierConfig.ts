/**
 * tierConfig.ts — MVP-03 single source of truth for tier → capability mapping
 * on the frontend. Server enforcement lives in migrations 20260807000000
 * (current_user_tier() + alert-cap trigger) and 20260811000000 (graded-price
 * RLS; the same migration made BIN comps free) — these helpers exist so the
 * UI never renders a surface the server would return empty/403 for.
 *
 * Fail-closed (MVP-03 business rule 3): anything unrecognized is "free".
 * Operator bypass (business rule 5) is the CALLER's job — combine with
 * useIsOperator, e.g. `tierAllowsGradedPrices(tier) || isOperator`.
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

/**
 * Graded price data (per-grade sold aggregates table + graded chart lines).
 * Replaced tierAllowsBinComps() on 2026-07-17 (migration 20260811000000):
 * BIN / active-listing comps are now free product data — the "View on eBay"
 * links are the affiliate surface, so every visitor sees them.
 */
export function tierAllowsGradedPrices(tier: SubscriptionTier): boolean {
  return isPaidTier(tier);
}

/** Creating price alerts (sold-threshold, hot-mover, graded). */
export function tierAllowsAlerts(tier: SubscriptionTier): boolean {
  return isPaidTier(tier);
}

/**
 * Per-tier alert-subscription caps. Server-enforced by the
 * `alert_subscriptions_enforce_cap` trigger; these numbers MUST stay in sync
 * with `alert_subscription_cap_for_tier(p_tier)` in migration 20260807000000.
 * Frontend mirror exists only for proactive UX (usage counter + disabling the
 * "+ Add alert" control at the cap) — it is NOT the access gate. The trigger
 * remains authoritative, so a stale mirror can never let a capped insert through.
 */
export const ALERT_CAP_BY_TIER: Readonly<Record<SubscriptionTier, number>> = {
  free: 0,
  collector_pro: 25,
  seller_pro: 25,
  collector_seller: 25,
  shop: 100,
};

/** Max alert subscriptions this tier may hold (0 for free). */
export function alertCapForTier(tier: SubscriptionTier): number {
  return ALERT_CAP_BY_TIER[tier] ?? 0;
}

/**
 * POST-13 collection CSV export. Paid-only; the per-run row cap lives in
 * `EXPORT_ROW_CAP_BY_TIER` (csvExport/collectionCsv.ts) — 500 for Pro tiers,
 * unlimited for Shop. Unlike the alert cap there is no server-side trigger to
 * mirror: the export is rendered client-side from rows RLS already scoped to
 * the owner, so the cap is a plan limit, not a security boundary.
 */
export function tierAllowsCollectionExport(tier: SubscriptionTier): boolean {
  return isPaidTier(tier);
}

/** PriceHistoryChart on the card detail page (free = current price only). */
export function tierAllowsPriceHistory(tier: SubscriptionTier): boolean {
  return isPaidTier(tier);
}
