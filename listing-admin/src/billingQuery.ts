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
