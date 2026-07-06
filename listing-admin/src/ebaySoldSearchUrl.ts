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
 */
function stripBracketQualifiers(name: string): string {
  const stripped = name.replace(/\s*\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
  return stripped || name;
}

export function ebaySoldSearchQuery(card: EbaySoldSearchSource): string | null {
  const name = (card.name ?? "").trim();
  if (!name) return null;
  const num = (card.card_number ?? "").trim();
  if (!num) return stripBracketQualifiers(name); // sealed product: name only
  // Strip an embedded card number (e.g. "Pikachu ex - 276/217") so it isn't
  // duplicated in the query — sellers title listings as "{name} {number}".
  const cleanName = name.replace(num, "").replace(/[\s\-–]+$/, "").trim() || name;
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
