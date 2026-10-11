/** Cadence after a successful comp ingest pass, by tier (hot = volatile). */
const TIER_DAYS_ACTIVE: Record<string, number> = {
  hot: 1,
  warm: 7,
  normal: 3,
  cold: 30,
};

const TIER_DAYS_SOLD: Record<string, number> = {
  hot: 1,
  warm: 7,
  normal: 3,
  cold: 30,
  // Cards that returned 0 eBay sold results — not typically sold individually.
  dormant: 365,
};

/**
 * Cold-tier sold cadence for a card whose comp is PRICED (data-audit PR 6,
 * 2026-10-08). The plain cold interval (30 d) is longer than the 21-day
 * staleness threshold the digest and admin views measure priced comps against
 * (`coalesce(last_checked_at, updated_at) < now() - 21 days`), so a cold priced
 * comp was "stale" by construction for ~9 of every 30 days. Matching the
 * threshold closes that gap. Empty placeholders keep 30 d (and dormancy keeps
 * 365 d) — there is no displayed price to keep fresh, and shortening them would
 * spend capacity on the population dormancy exists to park. The 21-day
 * threshold itself is settled (CLAUDE.md, Sold comps row) — this moves the
 * cadence to meet it, not the other way round.
 */
export const PRICED_COLD_SOLD_REFRESH_DAYS = 21;

const DAY_MS = 24 * 60 * 60 * 1000;

export function nextActiveRefreshAtIso(refreshTier: string | null | undefined): string {
  const tier = (refreshTier ?? "normal").toLowerCase();
  const days = TIER_DAYS_ACTIVE[tier] ?? TIER_DAYS_ACTIVE.normal;
  return new Date(Date.now() + days * DAY_MS).toISOString();
}

/**
 * `priced` = after this pass the finish's comp row carries a price
 * (average_price_cents not null) — the same population the 21-day staleness
 * metrics count. Only changes the cold tier; every other tier is unaffected.
 */
export function soldRefreshDays(
  refreshTier: string | null | undefined,
  opts: { priced?: boolean } = {},
): number {
  const tier = (refreshTier ?? "normal").toLowerCase();
  if (tier === "cold" && opts.priced) return PRICED_COLD_SOLD_REFRESH_DAYS;
  return TIER_DAYS_SOLD[tier] ?? TIER_DAYS_SOLD.normal;
}

export function nextSoldRefreshAtIso(
  refreshTier: string | null | undefined,
  opts: { priced?: boolean } = {},
): string {
  const days = soldRefreshDays(refreshTier, opts);
  return new Date(Date.now() + days * DAY_MS).toISOString();
}
