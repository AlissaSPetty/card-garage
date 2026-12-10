import type { MarketCardType } from "./rss_market.ts";

/** Finish variants we sync from Browse (one DB row each per pokemon_card_images row). */
export const MARKET_COMP_FINISHES: MarketCardType[] = [
  "Normal",
  "Holo",
  "Reverse Holo",
];

export interface PokemonCardCompSource {
  id: string;
  name: string | null;
  card_set: string | null;
  card_number: string | null;
  /** tcgcsv `/prices` keyed by subTypeName — drives which finishes exist for comps. */
  tcgplayer_prices_by_finish?: unknown;
  /** Legacy aggregate; counts as Normal when subtype Normal is absent. */
  tcgplayer_price_cents?: number | null;
  /** TCGplayer product ID — join key for PokemonPriceTracker lookups. */
  tcgplayer_product_id?: number | string | null;
  /** MSRP (sealed; manual, override or product-type default — 20261114000000). Guard baseline when TCG has none. */
  retail_price_cents?: number | null;
  /**
   * TCGplayer rarity. With a blank card_number it separates a real sealed
   * product (blank rarity) from an unnumbered single (20261003020000); the
   * PriceCharting matcher reads it (isSealedForPriceCharting). Absent = unknown,
   * treated as blank.
   */
  rarity?: string | null;
  /**
   * `pokemon_card_images.set_release_date` (YYYY-MM-DD; the override is already
   * applied by trigger). Drives the sold worker's launch-week handling
   * (price_discovery.ts, PR 5). Absent/null = no phase, behaviour unchanged.
   */
  set_release_date?: string | null;
}

/**
 * Plausibility baseline for a SEALED product's sold comp, in cents.
 *
 * Sealed has no per-finish TCG price to judge against (tcgFinishBaselineForFinish
 * is singles-only), and a large share of sealed rows carry no TCGplayer market
 * price at all — an unguarded asking-price estimate on those is exactly how
 * browse_estimate produced 858x outliers. So fall back to the
 * MSRP (`retail_price_cents`, migration 20260705030000), which for a sealed
 * product is a real anchor: boxes trade at a multiple OF MSRP, not
 * independently of it.
 *
 * Returns null when neither exists — callers degrade to the sample-size gate,
 * the same "nothing to judge" posture as sold_comp_ratio_ok.
 */
export function sealedSoldBaselineCents(
  row: PokemonCardCompSource,
): number | null {
  const tcg = row.tcgplayer_price_cents ?? 0;
  if (tcg > 0) return tcg;
  const msrp = row.retail_price_cents ?? 0;
  return msrp > 0 ? msrp : null;
}

/**
 * eBay search query strings: base, + holo, + reverse holo (order per plan).
 */
/** Appended to Browse/BIN searches to exclude graded card listings. */
const GRADED_EXCLUSIONS = "-PSA -CGC -BGS -SGC -BCCG -graded";

/**
 * Variant qualifiers that mark a listing as a DIFFERENT product than the plain
 * card (promo stamps, prerelease stamps, etc.) — these price wildly apart from
 * the base card, so a handful of them in a Browse result set skews the comp.
 * Each token is excluded ONLY when it does not appear in the card's own
 * name/set: promo cards ("SVP: Special Promos", "Special Delivery Pikachu")
 * legitimately carry these words in their listings.
 */
const VARIANT_EXCLUSION_TOKENS = ["promo", "special", "prerelease", "stamped"];

function variantExclusions(row: PokemonCardCompSource): string {
  const identity = `${row.name ?? ""} ${row.card_set ?? ""}`.toLowerCase();
  return VARIANT_EXCLUSION_TOKENS.filter((t) => !identity.includes(t))
    .map((t) => `-${t}`)
    .join(" ");
}

/**
 * Drop TCGplayer's bracketed AND parenthetical qualifiers from a SINGLE's name:
 * "Dragonite - 2/146 (National Championships) [Staff]" -> "Dragonite - 2/146".
 *
 * eBay sellers never title listings with that qualifier text, so leaving it in
 * ANDs unmatchable words into the query and returns zero results — which is why
 * high-value vintage/promo/staff singles had no sold data at all.
 *
 * Falls back to the original name if stripping would leave nothing (a name that
 * is ONLY a qualifier, e.g. "(Japanese)", keeps its parentheses — a blank query
 * is strictly worse than an unmatched one).
 *
 * SINGLES ONLY. Sealed deliberately keeps the bracket-only
 * `stripBracketQualifiers()` below — see its comment.
 *
 * Mirrored by `stripNameQualifiers()` in
 * listing-admin/src/ebaySoldSearchUrl.ts — keep the two in sync.
 */
export function stripNameQualifiers(name: string): string {
  const stripped = name
    .replace(/\s*\[[^\]]*\]/g, "")
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || name;
}

function baseQuery(row: PokemonCardCompSource, cardType: MarketCardType): string | null {
  const name = (row.name ?? "").trim();
  const num = (row.card_number ?? "").trim();
  if (!name || !num) return null;
  // 1. Drop TCGplayer's "(...)"/"[...]" qualifiers — they never appear in eBay
  //    listing titles. NOTE: variantExclusions() deliberately keeps reading the
  //    UNSTRIPPED row.name/card_set, so a card whose OWN identity is
  //    "(Prerelease)" still admits prerelease listings while a base card still
  //    excludes them.
  // 2. Strip the card number from the name if it was embedded (e.g.
  //    "Pikachu ex - 276/217") so it isn't duplicated in the query. Sellers
  //    title listings as "{name} {number}", not "{name with number} {set} {number}".
  // Whitespace is collapsed after the number strip (removing an inner number
  // leaves a double space) and a dangling "Dragonite - " separator is trimmed.
  const cleanName = stripNameQualifiers(name)
    .replace(num, "")
    .replace(/\s+/g, " ")
    .replace(/[\s\-–]+$/, "")
    .trim() || name;
  const base = `${cleanName} ${num}`;
  if (cardType === "Normal") return base;
  if (cardType === "Holo") return `${base} holo`;
  if (cardType === "Reverse Holo") return `${base} reverse holo`;
  return null;
}

/**
 * eBay search query for the Finding API (sold comps).
 * Does NOT include graded exclusions — graded listings are separated at parse
 * time by title detection and stored in graded_card_sold_comps instead.
 */
export function ebayFindingSearchQuery(
  row: PokemonCardCompSource,
  cardType: MarketCardType,
): string | null {
  return baseQuery(row, cardType);
}

/**
 * eBay search query for Browse API (BIN / active listing comps).
 * Includes graded exclusions because Browse results cannot be filtered by
 * title, plus variant exclusions (promo/special/... — see
 * VARIANT_EXCLUSION_TOKENS) for cards whose own identity doesn't carry them.
 */
export function ebayCompSearchQuery(
  row: PokemonCardCompSource,
  cardType: MarketCardType,
): string | null {
  const base = baseQuery(row, cardType);
  if (!base) return null;
  const variant = variantExclusions(row);
  return variant
    ? `${base} ${GRADED_EXCLUSIONS} ${variant}`
    : `${base} ${GRADED_EXCLUSIONS}`;
}

/** Stored `rss_title` / identity (not from eBay listing titles). */
export function canonicalMarketRssTitle(
  row: PokemonCardCompSource,
  cardType: MarketCardType,
): string | null {
  const name = (row.name ?? "").trim();
  const set = (row.card_set ?? "").trim();
  const num = (row.card_number ?? "").trim();
  if (!name || !set || !num) return null;
  const base = `Pokemon TCG ${name} ${set} ${num}`;
  if (cardType === "Holo") return `${base} Holo`;
  if (cardType === "Reverse Holo") return `${base} Reverse Holo`;
  return base;
}

/** True when card has no card number — i.e. sealed product (booster box, case, bundle). */
export function isSealedProduct(row: PokemonCardCompSource): boolean {
  return !(row.card_number ?? "").trim();
}

/**
 * Drop TCGplayer's bracketed qualifiers ("Base Set Booster Box [Revised
 * Unlimited Edition]") from a sealed-product name — eBay sellers almost never
 * title listings with them, so including the brackets returns zero results.
 * Falls back to the original name if stripping would leave nothing.
 *
 * Deliberately NOT unified onto `stripNameQualifiers()` (2026-08-29): sealed
 * names use parentheses for things a buyer searches ON — language/edition
 * markers like "(Japanese)" — where a single's parentheses are print-run
 * qualifiers eBay never carries. Unifying would silently widen every sealed
 * query. Singles get the parens strip; sealed stays bracket-only.
 */
export function stripBracketQualifiers(name: string): string {
  const stripped = name.replace(/\s*\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
  return stripped || name;
}

/**
 * eBay search query for a sealed product: search by product name only,
 * bracketed qualifiers removed. Mirrored by the sealed branch of
 * `ebaySoldSearchQuery()` in listing-admin/src/ebaySoldSearchUrl.ts.
 */
export function ebaySealedSearchQuery(row: PokemonCardCompSource): string | null {
  const name = (row.name ?? "").trim();
  return name ? stripBracketQualifiers(name) : null;
}

/** Stored `rss_title` for a sealed product. */
export function canonicalSealedRssTitle(row: PokemonCardCompSource): string | null {
  const name = (row.name ?? "").trim();
  return name ? `Pokemon TCG ${name}` : null;
}
