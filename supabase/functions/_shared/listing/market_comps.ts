import type { MarketCardType } from "./rss_market.ts";
import { isSingleCard } from "./catalog_kind.ts";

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
  /** MSRP (sealed; manual, override or product-type default — 20261120000000). Guard baseline when TCG has none. */
  retail_price_cents?: number | null;
  /**
   * TCGplayer rarity. With a blank card_number it separates a real sealed
   * product (blank rarity) from an unnumbered single (20261003020000) — it
   * drives isSealedProduct() / isSingleCard() (catalog_kind.ts) and the
   * PriceCharting matcher (isSealedForPriceCharting). Absent = unknown,
   * treated as blank, which makes every unnumbered row read as sealed: every
   * card loader feeding the query builders MUST select it (and `name`).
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
  if (!name) return null;
  if (!num) {
    // Unnumbered SINGLE (Victory Medal, Jumbo promo, WCD card, unnumbered
    // energy — catalog_is_single, 20261116000000): a numberless query. Sealed
    // and code cards stay null here; sealed is built by ebaySealedSearchQuery().
    if (!isSingleCard(row)) return null;
    return withFinishSuffix(numberlessSingleQueryBase(row), cardType);
  }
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
  return withFinishSuffix(`${cleanName} ${num}`, cardType);
}

function withFinishSuffix(base: string, cardType: MarketCardType): string | null {
  if (cardType === "Normal") return base;
  if (cardType === "Holo") return `${base} holo`;
  if (cardType === "Reverse Holo") return `${base} reverse holo`;
  return null;
}

/**
 * TCGplayer BUCKET sets — catalog groupings, not printed set names, so eBay
 * sellers do not title listings with them ("League & Championship Cards",
 * "World Championship Decks", "Deck Exclusives"). An unnumbered single in one
 * of these gets NO set words in its eBay query (every extra word is an AND
 * term that can only cost recall), except where the bucket has ONE word
 * sellers reliably use for every card in it: "jumbo".
 *
 * Map value = the replacement term, or null for none. Same set names as
 * VARIANT_SETS in deal_listing_identity.ts, which handles the identity side
 * (the title must still say "world"/"league"/"jumbo"/... — see its patterns).
 */
export const NUMBERLESS_QUERY_BUCKET_SETS: Readonly<Record<string, string | null>> = {
  "Jumbo Cards": "jumbo",
  "World Championship Decks": null,
  "League & Championship Cards": null,
  "Prize Pack Series Cards": null,
  "Deck Exclusives": null,
  "Miscellaneous Cards & Products": null,
  "Alternate Art Promos": null,
};

/** tcgcsv group-name era codes: "SWSH09: Brilliant Stars", "SM - Team Up". */
const SET_ERA_PREFIX = /^[A-Za-z]{1,6}[0-9]{0,3}(?:\.[0-9]+)?(?::\s*|\s+[-–—]\s+)/;

/** Lowercased word set (alphanumerics only) for the "already in the name" check. */
function queryWords(s: string): string[] {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Query base for an UNNUMBERED single (finish suffix not included).
 *
 * The rule (catalog-orphans-edge, 2026-12-20):
 *   1. NAME — `[...]` brackets dropped (TCGplayer tags such as "[Staff]"),
 *      but parenthesised qualifiers are KEPT as words: with no collector
 *      number they ARE the card's identity ("Victory Medal - 2010-2011 (Battle
 *      Road Spring)", "(2010 World Championships)"). Only the parenthesis
 *      CHARACTERS (and commas) go — eBay search reads "(a,b)" as an OR group. The literal
 *      word "Unnumbered" is dropped too: it is TCGplayer's annotation for
 *      exactly this case ("Psychic Energy (2017 Unnumbered)"), not a word
 *      sellers write. " - " separators and any token-leading dash become
 *      spaces — a leading "-" is eBay's exclusion operator.
 *   2. SET — appended so a generic name ("Psychic Energy", "Pikachu") is
 *      scoped to its printing: the tcgcsv era code is dropped ("SWSH09:
 *      Brilliant Stars" → "Brilliant Stars", "SM - Team Up" → "Team Up"),
 *      a TCGplayer bucket set is replaced per NUMBERLESS_QUERY_BUCKET_SETS
 *      (usually by nothing), and the set words are skipped when every one is
 *      already in the name.
 * Falls back to the bracket-stripped name if the clean-up leaves nothing.
 */
export function numberlessSingleQueryBase(row: PokemonCardCompSource): string {
  const name = (row.name ?? "").trim();
  const bracketless = stripBracketQualifiers(name);
  const cleanName = ebayPlainWords(bracketless.replace(/\bunnumbered\b/gi, " ")) ||
    bracketless;

  const set = (row.card_set ?? "").trim();
  const setTerm = Object.prototype.hasOwnProperty.call(NUMBERLESS_QUERY_BUCKET_SETS, set)
    ? NUMBERLESS_QUERY_BUCKET_SETS[set]
    : ebayPlainWords(set.replace(SET_ERA_PREFIX, ""));
  if (!setTerm) return cleanName;
  const nameWords = new Set(queryWords(cleanName));
  const setWords = queryWords(setTerm);
  if (setWords.length === 0 || setWords.every((w) => nameWords.has(w))) return cleanName;
  return `${cleanName} ${setTerm}`;
}

/**
 * Words safe to AND into an eBay query: parentheses and commas dropped (eBay
 * reads "(a,b)" as an OR group), standalone dashes dropped and a dash leading a
 * token removed (a leading "-" is eBay's exclusion operator), whitespace
 * collapsed. Inner hyphens ("2010-2011") are kept.
 */
function ebayPlainWords(s: string): string {
  return s
    .replace(/[(),]/g, " ")
    .replace(/(^|\s)[-–—]+(?=\s|$)/g, " ")
    .replace(/(^|\s)[-–—]+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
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

/**
 * Stored `rss_title` / identity (not from eBay listing titles):
 * "Pokemon TCG {name} {set} {number}[ Holo| Reverse Holo]".
 * An UNNUMBERED single (isSingleCard, 20261116000000) gets the same shape with
 * the number omitted — "Pokemon TCG {name} {set}" — name kept verbatim
 * (qualifiers included), exactly like the numbered form. Sealed and code cards
 * return null (sealed uses canonicalSealedRssTitle()).
 */
export function canonicalMarketRssTitle(
  row: PokemonCardCompSource,
  cardType: MarketCardType,
): string | null {
  const name = (row.name ?? "").trim();
  const set = (row.card_set ?? "").trim();
  const num = (row.card_number ?? "").trim();
  if (!name || !set) return null;
  if (!num && !isSingleCard(row)) return null;
  const base = num ? `Pokemon TCG ${name} ${set} ${num}` : `Pokemon TCG ${name} ${set}`;
  if (cardType === "Holo") return `${base} Holo`;
  if (cardType === "Reverse Holo") return `${base} Reverse Holo`;
  return base;
}

/**
 * True for sealed product (booster box, case, bundle) — and code cards, which
 * no sold/BIN path should treat as a card either. Since 20261116000000 this is
 * `!isSingleCard(row)` (catalog_kind.ts), NOT "blank card_number": an
 * unnumbered row WITH a rarity (Victory Medal, Jumbo promo, WCD card,
 * unnumbered energy) is a single and gets the single's per-finish handling and
 * its numberless query (numberlessSingleQueryBase). Requires `rarity` + `name`
 * on the row; absent rarity reverts to the old blank-number behaviour.
 */
export function isSealedProduct(row: PokemonCardCompSource): boolean {
  return !isSingleCard(row);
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
