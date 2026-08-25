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
 */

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

export type TcgBasisBadge = { label: string; title: string };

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
