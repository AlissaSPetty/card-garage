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

// ---------------------------------------------------------------------------
// Launch-window ("new release") honesty layer
// ---------------------------------------------------------------------------

/**
 * How long after a set's release date its TCGplayer price is treated as a
 * launch-window price rather than a settled one.
 *
 * **A STARTING POINT TO RE-MEASURE, NOT A CONSTANT.** Measured off ME05 (Pitch
 * Black), the only set in `tcgplayer_price_snapshots` with a full launch window
 * (snapshots begin 2026-04-29, so n=2 sets total): chase singles sat at ~2.5×
 * their settled price on release day, 1.31× at +5 days, 1.27× at +21 and 1.20×
 * at +30. 30 days is where the curve is close enough to flat to stop warning —
 * it is one set's shape, and should be re-measured once several more launch
 * windows are in the snapshot table.
 *
 * SEALED IS DELIBERATELY EXCLUDED by every caller: the same measurement put
 * sealed at 1.01×, because a preorder booster box has a real MSRP-anchored
 * market from day one. Warning on sealed would be a false alarm.
 */
export const NEW_RELEASE_WINDOW_DAYS = 30;

const NEW_RELEASE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * True when a set's release date puts its prices inside the launch window.
 *
 * A date in the FUTURE counts (preorder/announced product is the most presale
 * price there is). An absent or unparseable date is false — silence is the
 * standing convention for an unknown basis here (cf. `tcgPriceBasisBadge`),
 * and the catalog legitimately pins some groups' release date to NULL
 * (`set_release_date_override`, e.g. the "Miscellaneous Cards & Products"
 * catch-all).
 *
 * Takes the date as an argument rather than reaching for it: this module is
 * dependency-free on purpose (`CardPricingPanel.tsx` imports it and is shared
 * with the public-pages Astro build, which must not pull in Supabase).
 */
export function isNewReleaseDate(
  setReleaseDate: string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!setReleaseDate) return false;
  const ms = Date.parse(setReleaseDate);
  if (!Number.isFinite(ms)) return false;
  return now - ms <= NEW_RELEASE_WINDOW_DAYS * NEW_RELEASE_DAY_MS;
}

/**
 * The launch-window badge. Worded as "settles lower", never as "this price is
 * wrong": the number IS what TCGplayer is reporting today, and the claim we can
 * actually stand behind is the measured direction of the decay.
 */
export const NEW_RELEASE_BADGE: TcgBasisBadge = {
  label: "New release",
  title:
    `Released within the last ${NEW_RELEASE_WINDOW_DAYS} days. Launch-window prices run on presale demand and typically settle well below them — on recent sets, chase singles started around 2.5× their settled price and were still about 1.2× a month later. Treat this as a launch price, not a settled value.`,
};

/**
 * The honesty badges to show beside a TCGplayer price — zero, one or two.
 *
 * BOTH CAN APPLY AND BOTH ARE SHOWN, "New release" then "Asking" (data-audit
 * PR 3, operator decision 2026-09-28, confirmed 2026-10-05). This replaced a
 * one-badge precedence (new release first) that hid the asking basis on exactly
 * the launch-window tiles where it mattered: the home "Top cards" #2 was a
 * single $3,800 asking listing with no TCGplayer market price, reading only
 * "New release". The two say different things — the price is a launch price,
 * and the price is a listing rather than a sale average — so neither subsumes
 * the other.
 *
 * The new-release badge still covers the case the asking badge structurally
 * cannot catch — a presale row HAS a `market_cents`, so `tcgPrimaryBasis()`
 * returns `market` and the asking badge stays silent on it.
 *
 * `isSealed` suppresses the new-release badge only (sealed measured 1.01×); the
 * asking basis badge is unaffected by it.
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
  if (!opts.isSealed && isNewReleaseDate(opts.setReleaseDate, now)) out.push(NEW_RELEASE_BADGE);
  const asking = tcgPriceBasisBadge(basis);
  if (asking) out.push(asking);
  return out;
}
