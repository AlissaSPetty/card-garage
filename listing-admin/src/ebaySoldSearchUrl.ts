/**
 * Outbound eBay sold/completed search links (user's browser does the fetching —
 * we never crawl eBay search pages server-side; see sold-comps source chain for
 * the data we do ingest).
 *
 * Query construction mirrors `_shared/listing/market_comps.ts` (baseQuery /
 * ebaySealedSearchQuery): singles search "{name} {number}", sealed products
 * search by name only.
 */

export type EbaySoldSearchSource = {
  name: string | null;
  card_set: string | null;
  card_number: string | null;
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

export function ebaySoldSearchQuery(card: EbaySoldSearchSource): string | null {
  const name = (card.name ?? "").trim();
  if (!name) return null;
  const num = (card.card_number ?? "").trim();
  if (!num) return stripBracketQualifiers(name); // sealed product: name only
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
  if ((card.card_number ?? "").trim()) {
    params.set("_sacat", EBAY_POKEMON_SINGLES_CATEGORY);
  }
  return `https://www.ebay.com/sch/i.html?${params.toString()}`;
}
