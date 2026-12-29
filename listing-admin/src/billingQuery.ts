/**
 * Shared TanStack cache-key prefix for the signed-in user's billing tier.
 *
 * Lives in its own module (extracted from the deleted BillingPage on
 * 2026-08-08 when the standalone /billing route was removed in favour of the
 * `/settings` Plan & billing section) so every tier reader —
 * useSubscriptionTier, useIsOperator, SettingsPage, and the IDB
 * dehydration filter in main.tsx — shares ONE key without depending on a page
 * component. Excluded from IDB persistence in main.tsx.
 */
export const BILLING_QUERY_PREFIX = "billing-subscription";

/**
 * Subscription status for the payment-failed notice (DowngradeCountdownBanner).
 * Its own key, not `BILLING_QUERY_PREFIX`: that one is registered with other
 * selects, and whichever fetched last would decide the shape.
 */
export const BILLING_PERIOD_QUERY_PREFIX = "billing-period";

/**
 * `preview_downgrade_effects()` — what a drop to the free tier would archive,
 * flip public and delete. Counts a specific user's binders and alerts, so it
 * gets the same no-IndexedDB treatment as the rest of the per-user reads.
 */
export const DOWNGRADE_PREVIEW_QUERY_PREFIX = "downgrade-preview";
