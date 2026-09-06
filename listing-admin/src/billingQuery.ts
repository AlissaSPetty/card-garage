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
 * Renewal window + subscription status for the `/collection` downgrade
 * countdown banner (collaborative binders §7).
 *
 * DELIBERATELY NOT `BILLING_QUERY_PREFIX`. Two callers already register that
 * key with different selects — `useSubscriptionTier` fetches `tier` alone,
 * `SettingsPage` fetches four columns — so whichever observer last set the
 * query's options decides which shape lands in the cache. Reading
 * `current_period_end` off that key would return `undefined` on any page where
 * the narrow one won, and the banner would silently never render. A separate
 * key costs one small select and cannot be starved by the other two.
 */
export const BILLING_PERIOD_QUERY_PREFIX = "billing-period";

/**
 * `preview_downgrade_effects()` — what a drop to the free tier would archive,
 * flip public and delete. Counts a specific user's binders and alerts, so it
 * gets the same no-IndexedDB treatment as the rest of the per-user reads.
 */
export const DOWNGRADE_PREVIEW_QUERY_PREFIX = "downgrade-preview";
