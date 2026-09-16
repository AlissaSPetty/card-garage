// Shared catalog-tile helpers + constants, extracted from PokemonDashboard so
// both the dashboard-hosted grid and the standalone <CatalogGrid> (used by the
// dashboard AND the /search page) render tiles from one source. Pure/formatting
// only — no React, no data fetching.
import { collectionKey } from "./useCollection";
import type { TcgFinish } from "./tcgFinishScope";
import type {
  PokemonCardImageRow,
  CardSortOption,
  SealedSortOption,
} from "./pokemonDashboardGridFetch";
import { SOLD_COMP_TRUST_MIN_SAMPLE } from "./soldCompSource";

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
};

// Includes last_verified_empty_at so hover-prefetched rows (cache key
// ["card-detail-sold-comps", id]) carry every field CardDetailPage renders.
export const SOLD_COMP_SELECT =
  "id, pokemon_card_image_id, card_type, average_price_cents, sample_size, updated_at, source, source_confidence, last_checked_at, last_verified_empty_at, min_price_cents, max_price_cents, most_recent_sold_price_cents, most_recent_sold_end_at";

export const SET_VALUE_RANK_MIN_CENTS = 100;

// Sealed products have no finish variants — sold/BIN comps already treat
// them as a single 'Normal' row (see CLAUDE.md §3), so collecting them
// reuses that same convention: one quantity per product, card_type 'Normal'.
export const SEALED_PRODUCT_CARD_TYPE = "Normal";

// Exhaustive over both sort unions — adding a sort value without a caption
// is a compile error.
export const SORT_LABELS: Record<CardSortOption | SealedSortOption, string> = {
  card_number: "set number",
  card_number_asc: "card number low → high",
  card_number_desc: "card number high → low",
  relevance: "best match — newest set first",
  name_asc: "name A → Z",
  name_desc: "name Z → A",
  price_low: "price low → high",
  price_high: "price high → low",
  release_new: "release newest → oldest",
  release_old: "release oldest → newest",
};

// Mirrors the retailer checks in public.sealed_product_category() (SQL) —
// products get the DB "retail_stores" category from the same store names,
// but the category alone doesn't say *which* store. Tile names get
// truncated in the grid, so callers show this as a badge to disambiguate.
export function retailStoreLabel(name: string | null | undefined): string | null {
  if (!name) return null;
  if (/\bcostco\b/i.test(name)) return "Costco";
  if (/sam'?s club/i.test(name)) return "Sam's Club";
  if (/\btarget exclusive\b/i.test(name)) return "Target";
  return null;
}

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

export function fmtTcgplayerDelta(cents: number | null): string {
  if (cents == null) return "—";
  const sign = cents > 0 ? "+" : "";
  return `${sign}$${(cents / 100).toFixed(2)}`;
}

export function tcgplayerDeltaToneClass(cents: number | null): string {
  if (cents == null) return "tcgplayer-delta-na";
  if (cents > 0) return "tcgplayer-delta-up";
  if (cents < 0) return "tcgplayer-delta-down";
  return "tcgplayer-delta-flat";
}

export function isCardOwned(cardId: string, quantities: Record<string, number> | undefined): boolean {
  if (!quantities) return false;
  const prefix = `${cardId}::`;
  return Object.keys(quantities).some((k) => k.startsWith(prefix) && quantities[k] > 0);
}

export function cardOwnedTotal(cardId: string, finishes: TcgFinish[], quantities: Record<string, number> | undefined): number {
  if (!quantities) return 0;
  return finishes.reduce((s, f) => s + (quantities[collectionKey(cardId, f)] ?? 0), 0);
}

export function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  const suffix = { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th";
  return `${n}${suffix}`;
}

export function fmtCents(cents: number | null): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toFixed(2)}`;
}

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

export function tcgDeltaCentsForFinish(
  row: PokemonCardImageRow,
  finish: TcgFinish,
): number | null {
  switch (finish) {
    case "Normal":
      return row.tcgplayer_delta_normal_cents;
    case "Holo":
      return row.tcgplayer_delta_holo_cents;
    case "Reverse Holo":
      return row.tcgplayer_delta_reverse_holo_cents;
    default:
      return null;
  }
}

/**
 * Returns a compact "$X–$Y" range string when the sold comp range is
 * meaningful: both min and max are non-null, they differ, and the sample is
 * large enough to support a range (sampleSize >= 2, or null which means the
 * source publishes no count — treated as sufficient). Returns null otherwise
 * (sampleSize 0 = verified-empty; sampleSize 1 = single sale, no range).
 */
export function soldRangeLabel(
  minCents: number | null | undefined,
  maxCents: number | null | undefined,
  sampleSize: number | null | undefined,
): string | null {
  if (minCents == null || maxCents == null) return null;
  if (minCents === maxCents) return null;
  // sampleSize null = source publishes no count (PriceCharting) — treat as
  // sufficient. sampleSize 0 = verified-empty placeholder. sampleSize 1 =
  // single sale; no range is meaningful.
  if (sampleSize !== null && sampleSize !== undefined && sampleSize < 2) return null;
  return `${fmtCents(minCents)}–${fmtCents(maxCents)}`;
}

/**
 * True when a sold comp sample is thin enough to warrant a low-confidence
 * inline cue: sampleSize is a positive integer below SOLD_COMP_TRUST_MIN_SAMPLE.
 * NULL (PriceCharting — no count published) and 0 (verified-empty) are both
 * excluded — only show the cue when we have an actual small count.
 */
export function isThinSoldSample(sampleSize: number | null | undefined): boolean {
  return sampleSize != null && sampleSize > 0 && sampleSize < SOLD_COMP_TRUST_MIN_SAMPLE;
}
