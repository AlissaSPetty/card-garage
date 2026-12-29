// Formatting and price helpers shared by every card tile. No React, no data fetching.
import type { TcgFinish } from "./tcgFinishScope";

export type MarketSoldCompRow = {
  id: string;
  pokemon_card_image_id: string | null;
  card_type: string;
  average_price_cents: number | null;
  /** NULL = the source publishes no count (PriceCharting); 0 = verified empty. */
  sample_size: number | null;
  updated_at: string;
  source: string | null;
  source_confidence: number | null;
  last_checked_at: string | null;
  min_price_cents: number | null;
  max_price_cents: number | null;
  most_recent_sold_price_cents: number | null;
  most_recent_sold_end_at: string | null;
  /** 20261104000000 — read by CardDetailPage's eBay Sold card (via the prefetch cache). */
  launch_week_included?: boolean | null;
};

// Includes last_verified_empty_at (and launch_week_included) so hover-prefetched
// rows (cache key ["card-detail-sold-comps", id]) carry every field
// CardDetailPage renders.
export const SOLD_COMP_SELECT =
  "id, pokemon_card_image_id, card_type, average_price_cents, sample_size, updated_at, source, source_confidence, last_checked_at, last_verified_empty_at, min_price_cents, max_price_cents, most_recent_sold_price_cents, most_recent_sold_end_at, launch_week_included";

export const SET_VALUE_RANK_MIN_CENTS = 100;

/** "ME05: Phantasmal Flames" -> "Phantasmal Flames" — grid tiles read the
 *  set code as noise (same rule as CardDetailPage/SetCompletionPage). */
export function stripSetCodePrefix(name: string): string {
  return name.replace(/^[A-Za-z0-9]{2,6}:\s+/, "");
}

export function formatCardNumberDisplay(n: string | null | undefined): string {
  if (n == null) return "—";
  const t = n.trim();
  if (!t) return "—";
  const m = t.match(/^(\d{1,4})\s*\/\s*(\d{1,4})$/);
  if (m) return `${m[1]}/${m[2]}`;
  return t;
}

/** TCGplayer card names usually end "… - 025/165". The tile renders the number
 *  as its own non-truncating element, so strip it from the name — the name's
 *  ellipsis then eats the name, never the number. No-op when the name doesn't
 *  end with the card's own number. */
export function stripTrailingCardNumber(name: string, cardNumber: string | null | undefined): string {
  const num = cardNumber?.trim();
  if (!num) return name;
  const esc = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = name.replace(new RegExp(`\\s*[-–—]\\s*${esc}\\s*$`), "");
  return stripped || name;
}

export function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  const suffix = { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th";
  return `${n}${suffix}`;
}

export { fmtCents } from "./priceFormat";

export function compKey(pokemonId: string, cardType: string): string {
  return `${pokemonId}::${cardType}`;
}

export type TcgFinishPrices = {
  market_cents: number | null;
  low_cents: number | null;
  high_cents: number | null;
  direct_cents: number | null;
};

export function parseTcgFinishPrices(v: unknown): TcgFinishPrices | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const n = (k: string) => {
    const x = o[k];
    return typeof x === "number" && Number.isFinite(x) ? x : null;
  };
  return {
    market_cents: n("market_cents"),
    low_cents: n("low_cents"),
    high_cents: n("high_cents"),
    direct_cents: n("direct_cents"),
  };
}

export function tcgcsvPricesForFinish(
  raw: Record<string, unknown> | null | undefined,
  finish: TcgFinish,
): TcgFinishPrices | null {
  if (!raw) return null;
  const tryKeys: Record<TcgFinish, string[]> = {
    Normal: ["Normal", "normal"],
    Holo: ["Holofoil", "Holo", "holofoil"],
    "Reverse Holo": ["Reverse Holofoil", "Reverse Holo", "reverse holofoil"],
  };
  for (const key of tryKeys[finish]) {
    const d = parseTcgFinishPrices(raw[key]);
    if (
      d &&
      (d.market_cents != null ||
        d.low_cents != null ||
        d.high_cents != null ||
        d.direct_cents != null)
    ) {
      return d;
    }
  }
  return null;
}

export function tcgPrimaryCents(d: TcgFinishPrices | null): number | null {
  if (!d) return null;
  return d.market_cents ?? d.low_cents ?? d.direct_cents ?? null;
}

// soldRangeLabel / isThinSoldSample live in the dependency-free soldRange.ts so
// CardPricingPanel (shared with the public-pages Astro build) can import them
// without dragging this module's useCollection -> supabaseClient chain along.
export { soldRangeLabel, isThinSoldSample } from "./soldRange";
