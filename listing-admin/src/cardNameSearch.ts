/**
 * Tokenized, word-boundary name matching for every catalog name search.
 *
 * The name filter used to be ONE `ilike '%<the whole query as typed>%'`, which
 * makes the catalog's own punctuation and word order a precondition for finding
 * anything. Measured against the real 32,828-row catalog (2026-09-18), these
 * all returned ZERO rows: `mr mime` (catalog: "Mr. Mime"), `ho oh` ("Ho-Oh"),
 * `type null` ("Type: Null"), `porygon z`, `jangmo o`, and — because a contains
 * match is one contiguous phrase — `elite trainer box surging` and `pika vmax`.
 * Nobody types the period in "Mr. Mime", and a collector searching sealed
 * product does not know the catalog's word order.
 *
 * So: split the query on punctuation and whitespace, and match each token
 * INDEPENDENTLY with a word-boundary regex (`\y`), ANDed. PostgREST's `imatch`
 * operator (`~*`) applies repeated same-column filters as AND, and these
 * patterns are served by the EXISTING `idx_pokemon_card_images_name_trgm`
 * pg_trgm GIN index (1.4 ms, verified by EXPLAIN) — no index work, no
 * migration, no RPC.
 *
 * Token → pattern ("variant B"), chosen because it never returns FEWER rows
 * than the old contains match for any query measured:
 *   - the LAST token gets the prefix form `\ytoken` — the user may still be
 *     mid-word, and a live-search that drops results on the next keystroke
 *     reads as broken;
 *   - an EARLIER token of 1–2 characters gets the bounded form `\ytoken\y`,
 *     because a two-letter prefix matches half the catalog ("ho" → Honchkrow,
 *     Hoppip, Hoothoot) and the user has already moved past it;
 *   - every other earlier token gets the prefix form `\ytoken`.
 *
 * Measured rows, old → new: `mewtwo v` 23→27, `mew ex` 24→91, `charizard ex`
 * 61→78, `pikachu vmax` 18→18, `chari` 302→302, `mr mime` 0→40, `ho oh` 0→62,
 * `elite trainer box surging` 0→7.
 *
 * Pure — no Supabase, no React. Callers apply the patterns; see
 * pokemonDashboardGridFetch.ts, collection/useQuickAddSearch.ts and
 * csvImport/matchCsvRowToCard.ts.
 */

/**
 * Tokens past this are dropped (the FIRST 8 are kept). A PostgREST filter rides
 * in the URL, so an unbounded token count is an unbounded query string; eight
 * is far past any real card or sealed-product name.
 */
export const MAX_NAME_SEARCH_TOKENS = 8;

/**
 * Splits on every run of non-alphanumeric characters, which is what makes
 * "mr. mime", "ho-oh", "type: null" and "iono's bellibolt" tokenize the same
 * way whether or not the user typed the punctuation.
 */
export function nameSearchTokens(raw: string): string[] {
  return raw
    .split(/[^A-Za-z0-9]+/)
    .filter((t) => t.length > 0)
    .map((t) => t.toLowerCase())
    .slice(0, MAX_NAME_SEARCH_TOKENS);
}

/**
 * Word-boundary `imatch` patterns for `raw`, one per token, to be ANDed.
 * Returns null when the query carries nothing to search on (empty, whitespace,
 * or punctuation only) — callers must treat that as "apply no name filter",
 * never as "match nothing".
 *
 * LOAD-BEARING SAFETY NOTE: a token is `[A-Za-z0-9]+` BY CONSTRUCTION (that is
 * the complement of the split above), so no regex metacharacter can survive
 * into a pattern and NO ESCAPING IS NEEDED — nor may any be added. If the
 * tokenizer is ever widened to keep a non-alphanumeric character, this becomes
 * a regex-injection surface (a stray `(` is a malformed-pattern 500, and worse
 * shapes are catastrophic-backtracking fuel) and the escaping has to arrive in
 * the SAME change.
 */
export function nameSearchPatterns(raw: string): string[] | null {
  const tokens = nameSearchTokens(raw);
  if (tokens.length === 0) return null;
  const lastIndex = tokens.length - 1;
  return tokens.map((token, i) =>
    i === lastIndex || token.length > 2 ? `\\y${token}` : `\\y${token}\\y`,
  );
}
