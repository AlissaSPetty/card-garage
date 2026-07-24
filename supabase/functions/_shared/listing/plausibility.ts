/**
 * Shared plausibility ceilings for fetch/parse guards.
 *
 * Unit-explicit names on purpose: mixing a dollars bound with a cents value
 * (or vice-versa) is a 100× bug, so the unit lives in the constant name and
 * every call site must match it.
 */

/** Max plausible per-item price in DOLLARS ($1M). Above this → sentinel/garbage, reject. */
export const MAX_PLAUSIBLE_PRICE_USD = 1_000_000;

/** Max plausible eBay Browse per-item price in CENTS (= $100k). */
export const MAX_BROWSE_PRICE_CENTS = 10_000_000;

/** Max plausible shipping charge in DOLLARS ($500). Above this → treat as unknown. */
export const MAX_SHIPPING_USD = 500;
