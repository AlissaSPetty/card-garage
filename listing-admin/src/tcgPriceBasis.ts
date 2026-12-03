/**
 * Honesty label for a TCGplayer price's BASIS.
 *
 * The catalog collapses a finish's tcgcsv prices to one number with
 * `tcgPrimaryCents()` = `market_cents ?? low_cents ?? direct_cents`. When
 * `market_cents` is null the shown number is an *asking / listing* price
 * (lowest current listing, or the TCGplayer Direct price), NOT a market
 * (sold-derived) average — and it otherwise renders with no indication. This
 * mirrors the eBay sold-vs-asking honesty layer (`soldCompSource.ts`) on the
 * TCG side.
 *
 * Pure and dependency-free ON PURPOSE: `CardPricingPanel.tsx` imports this and
 * is shared with the public-pages Astro build, which must not pull in Supabase.
 *
 * `tcgPrimaryBasis()` MUST mirror `tcgPrimaryCents()`'s `?? ` order (co-located
 * copies live in `catalogTile.ts` and `CardPricingPanel.tsx`) — the unit test
 * asserts the two agree. Only `low` is ever the displayed fallback in practice
 * (measured 2026-08-24: `direct` is always shadowed by `low`); `direct` is
 * handled for completeness.
 *
 * The launch-window ("new release") honesty layer that used to live in this
 * file moved to `priceDiscovery.ts` (price-discovery plan, PR 1, 2026-12-01):
 * see `priceDiscoveryBadge()`. The old `NEW_RELEASE_WINDOW_DAYS` (30 days,
 * singles only) and its "sealed measured 1.01×" premise are retired — the
 * 2026-12-01 re-measurement found sealed at 1.5–1.8× at day 0, not 1.01× (that
 * figure was n=1 set, measured inside the launch-window price freeze; see
 * `docs/decisions/LAUNCH_WINDOW_PRICE_FREEZE.md`). `tcgPriceBadges()` below
 * still composes the price-discovery chip with the asking badge, so every
 * call site keeps working unchanged — sealed is now INCLUDED (45-day window).
 */
import { priceDiscoveryDay, priceDiscoveryPhase, priceDiscoveryBadge, type TcgBasisBadge } from "./priceDiscovery";

export type { TcgBasisBadge };

export type TcgBasisPrices = {
  market_cents: number | null;
  low_cents: number | null;
  direct_cents: number | null;
};

export type TcgPriceBasis = "market" | "low" | "direct";

/** Which field tcgPrimaryCents() would select. Null when the finish has no primary price. */
export function tcgPrimaryBasis(d: TcgBasisPrices | null | undefined): TcgPriceBasis | null {
  if (!d) return null;
  if (d.market_cents != null) return "market";
  if (d.low_cents != null) return "low";
  if (d.direct_cents != null) return "direct";
  return null;
}

/**
 * Honesty badge for a non-market TCG price. Null for `market` (the trusted,
 * sold-derived case) and for a null basis (no price / unknown) — silence is the
 * safe default, matching `soldMetaDescriptionPhrase`. `low` and `direct` both
 * get the "Asking" label (both are listing prices, not sale averages) with a
 * basis-specific tooltip.
 */
export function tcgPriceBasisBadge(basis: TcgPriceBasis | null | undefined): TcgBasisBadge | null {
  switch (basis) {
    case "low":
      return {
        label: "Asking",
        title:
          "TCGplayer has no market (sold-derived) price for this card yet — this is the lowest current listing price, an asking price, not a sale average.",
      };
    case "direct":
      return {
        label: "Asking",
        title:
          "TCGplayer has no market (sold-derived) price for this card yet — this is the TCGplayer Direct listing price, not a sale average.",
      };
    default:
      return null;
  }
}

/**
 * The honesty badges to show beside a TCGplayer price — zero, one or two.
 *
 * BOTH CAN APPLY AND BOTH ARE SHOWN, "Price discovery"/"Presale" then
 * "Asking" (data-audit PR 3 set this precedent for the old "New release"
 * badge; price-discovery PR 1 keeps it). The price-discovery chip covers the
 * case the asking badge structurally cannot catch — a presale row HAS a
 * `market_cents`, so `tcgPrimaryBasis()` returns `market` and the asking badge
 * stays silent on it.
 *
 * `isSealed` now selects the 45-day sealed window instead of suppressing the
 * chip (sealed is no longer exempt — see the file docblock).
 */
export function tcgPriceBadges(
  basis: TcgPriceBasis | null | undefined,
  opts: {
    setReleaseDate?: string | null;
    isSealed?: boolean;
  } = {},
  now: number = Date.now(),
): TcgBasisBadge[] {
  const out: TcgBasisBadge[] = [];
  const phase = priceDiscoveryPhase(opts.setReleaseDate, Boolean(opts.isSealed), now);
  const day = priceDiscoveryDay(opts.setReleaseDate, now);
  const discovery = priceDiscoveryBadge(phase, day);
  if (discovery) out.push(discovery);
  const asking = tcgPriceBasisBadge(basis);
  if (asking) out.push(asking);
  return out;
}
