/**
 * Outbound eBay sold/completed search links (user's browser does the fetching —
 * we never crawl eBay search pages server-side; see sold-comps source chain for
 * the data we do ingest).
 *
 * Query construction mirrors `_shared/listing/market_comps.ts` (baseQuery /
 * numberlessSingleQueryBase / ebaySealedSearchQuery): numbered singles search
 * "{name} {number}", unnumbered singles (catalogKind.ts isSingleCard,
 * 20261116000000) search "{name words} {set}", sealed products search by name
 * only.
 */
import { isSingleCard } from "./catalogKind";

export type EbaySoldSearchSource = {
  name: string | null;
  card_set: string | null;
  card_number: string | null;
  /**
   * Separates an unnumbered single from sealed product (isSingleCard). Optional
   * so narrow callers compile; absent = blank = an unnumbered row is sealed.
   */
  rarity?: string | null;
};

/** eBay category: Pokémon TCG individual cards. */
const EBAY_POKEMON_SINGLES_CATEGORY = "183454";

/**
 * Mirrors `stripBracketQualifiers()` in `_shared/listing/market_comps.ts`:
 * TCGplayer's bracketed qualifiers ("[Revised Unlimited Edition]") return zero
 * eBay results because sellers don't title listings with them.
 *
 * SEALED ONLY — brackets, not parentheses. Deliberately not unified with
 * `stripNameQualifiers()` below; same reasoning as the Edge copy.
 */
function stripBracketQualifiers(name: string): string {
  const stripped = name.replace(/\s*\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
  return stripped || name;
}

/**
 * Mirrors `stripNameQualifiers()` in `_shared/listing/market_comps.ts`:
 * a SINGLE's TCGplayer name carries print-run qualifiers in BOTH brackets and
 * parentheses ("Dragonite - 2/146 (National Championships) [Staff]") that eBay
 * listings never carry, so they AND unmatchable words into the query and return
 * nothing. Falls back to the original name if stripping would leave it empty.
 */
export function stripNameQualifiers(name: string): string {
  const stripped = name
    .replace(/\s*\[[^\]]*\]/g, "")
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || name;
}

/** Mirrors NUMBERLESS_QUERY_BUCKET_SETS in `_shared/listing/market_comps.ts`. */
const NUMBERLESS_QUERY_BUCKET_SETS: Readonly<Record<string, string | null>> = {
  "Jumbo Cards": "jumbo",
  "World Championship Decks": null,
  "League & Championship Cards": null,
  "Prize Pack Series Cards": null,
  "Deck Exclusives": null,
  "Miscellaneous Cards & Products": null,
  "Alternate Art Promos": null,
};

const SET_ERA_PREFIX = /^[A-Za-z]{1,6}[0-9]{0,3}(?:\.[0-9]+)?(?::\s*|\s+[-–—]\s+)/;

function queryWords(s: string): string[] {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** Mirrors `ebayPlainWords()` in `_shared/listing/market_comps.ts`. */
function ebayPlainWords(s: string): string {
  return s
    .replace(/[(),]/g, " ")
    .replace(/(^|\s)[-–—]+(?=\s|$)/g, " ")
    .replace(/(^|\s)[-–—]+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Mirrors `numberlessSingleQueryBase()` in `_shared/listing/market_comps.ts`
 * (see its docblock for the rule): qualifier words kept, brackets and
 * "Unnumbered" dropped, set appended minus its era code unless it is a
 * TCGplayer bucket set or already in the name.
 */
export function numberlessSingleQueryBase(card: EbaySoldSearchSource): string {
  const name = (card.name ?? "").trim();
  const bracketless = stripBracketQualifiers(name);
  const cleanName = ebayPlainWords(bracketless.replace(/\bunnumbered\b/gi, " ")) ||
    bracketless;
  const set = (card.card_set ?? "").trim();
  const setTerm = Object.prototype.hasOwnProperty.call(NUMBERLESS_QUERY_BUCKET_SETS, set)
    ? NUMBERLESS_QUERY_BUCKET_SETS[set]
    : ebayPlainWords(set.replace(SET_ERA_PREFIX, ""));
  if (!setTerm) return cleanName;
  const nameWords = new Set(queryWords(cleanName));
  const setWords = queryWords(setTerm);
  if (setWords.length === 0 || setWords.every((w) => nameWords.has(w))) return cleanName;
  return `${cleanName} ${setTerm}`;
}

export function ebaySoldSearchQuery(card: EbaySoldSearchSource): string | null {
  const name = (card.name ?? "").trim();
  if (!name) return null;
  const num = (card.card_number ?? "").trim();
  if (!num) {
    // Unnumbered single (Victory Medal, Jumbo promo) vs sealed product.
    return isSingleCard(card) ? numberlessSingleQueryBase(card) : stripBracketQualifiers(name);
  }
  // Mirrors baseQuery() in `_shared/listing/market_comps.ts`: drop the "(...)"
  // / "[...]" qualifiers, then strip an embedded card number (e.g.
  // "Pikachu ex - 276/217") so it isn't duplicated — sellers title listings as
  // "{name} {number}". Collapse whitespace after the number strip, then trim a
  // dangling "Dragonite - " separator.
  const cleanName = stripNameQualifiers(name)
    .replace(num, "")
    .replace(/\s+/g, " ")
    .replace(/[\s\-–]+$/, "")
    .trim() || name;
  return `${cleanName} ${num}`;
}

export function ebaySoldSearchUrl(card: EbaySoldSearchSource): string | null {
  const query = ebaySoldSearchQuery(card);
  if (!query) return null;
  const params = new URLSearchParams({
    _nkw: `${query} pokemon`,
    LH_Sold: "1",
    LH_Complete: "1",
  });
  if (isSingleCard(card)) {
    params.set("_sacat", EBAY_POKEMON_SINGLES_CATEGORY);
  }
  return `https://www.ebay.com/sch/i.html?${params.toString()}`;
}
