/**
 * Omnibox parsing for the catalog search box.
 *
 * Someone looking up a card they just pulled is holding it: they can read the
 * name and the collector number off the front, but usually NOT the set name —
 * the set is a symbol, not a word. So the search box accepts both facts in one
 * string ("Charizard 199/165", "199/165", "charizard 4") and this module splits
 * them, instead of making the set dropdown a prerequisite for the lookup.
 *
 * Pure — no Supabase, no React. The grid fetch applies the result; see
 * pokemonDashboardGridFetch.ts.
 */

export type ParsedCardSearch = {
  /** Residual free text for the name match. "" when the query was only a number. */
  name: string;
  /**
   * Collector numerator, from "199/165" or a bare "199". Applied as an EXACT
   * match against `card_number_sort_primary` rather than a substring match on
   * `card_number`, so "4" finds card 4 and not 4/14/142 — see the note on
   * `numberText` for the case that still needs a substring.
   */
  number: number | null;
  /**
   * Collector denominator ("the 165 in 199/165") — the set's base size. Matched
   * against `card_number_sort_secondary`. Worth keeping: name + denominator is
   * very nearly a unique key, which is what lets the lookup skip the set pick.
   */
  setTotal: number | null;
  /**
   * A number token that is not purely digits — "TG12", "SWSH284", "GG01",
   * "SV107/SV122". The sort columns strip letters (see the view definition in
   * 20260430120000), so "TG12" and "12" both land on 12 there; these match as a
   * substring on `card_number` instead, which keeps the letters significant.
   */
  numberText: string | null;
  /** The query as typed, trimmed. */
  raw: string;
};

export const EMPTY_PARSED_CARD_SEARCH: ParsedCardSearch = {
  name: "",
  number: null,
  setTotal: null,
  numberText: null,
  raw: "",
};

/**
 * "199/165", "SV107/SV122", "TG12/TG30" — an optional letter prefix on each
 * side. Anchored to token boundaries so a stray slash inside a name (there are
 * none today, but "Ho-Oh & Lugia" shows names are not plain words) cannot
 * half-match.
 */
const SLASH_NUMBER = /(?:^|\s)#?([A-Za-z]{0,5})(\d{1,4})\s*\/\s*([A-Za-z]{0,5})(\d{1,4})(?=\s|$)/;

/** A standalone "199" or "#199". */
const BARE_NUMBER = /(?:^|\s)#\s*(\d{1,4})(?=\s|$)|(?:^|\s)(\d{1,4})(?=\s|$)/g;

/** A standalone alphanumeric number: "SWSH284", "TG12", "GG01". */
const PREFIXED_NUMBER = /(?:^|\s)#?([A-Za-z]{1,5}\d{1,4})(?=\s|$)/g;

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Splits a search string into a name part and a collector-number part.
 *
 * Only ONE number token is ever extracted, and slash form wins over bare form —
 * the goal is to be predictable, not maximally clever. Anything unrecognized
 * stays in `name`, so the worst case is the behaviour the box had before.
 */
export function parseCardSearchQuery(raw: string): ParsedCardSearch {
  const q = collapse(raw ?? "");
  if (!q) return { ...EMPTY_PARSED_CARD_SEARCH };

  const slash = q.match(SLASH_NUMBER);
  if (slash) {
    const [matched, numPrefix, num, totalPrefix, total] = slash;
    const rest = collapse(q.replace(matched, " "));
    // A letter prefix on either side means the letters carry meaning (TG12 is
    // not card 12), so fall back to a substring match on the printed number.
    if (numPrefix || totalPrefix) {
      return {
        name: rest,
        number: null,
        setTotal: null,
        numberText: collapse(matched).replace(/^#/, ""),
        raw: q,
      };
    }
    return {
      name: rest,
      number: Number(num),
      setTotal: Number(total),
      numberText: null,
      raw: q,
    };
  }

  // Take the LAST standalone number: "charizard 4" reads as name-then-number,
  // and a leading number is far more likely to belong to a name (a set name
  // like "151" typed here is the known collision — it resolves as a collector
  // number, which is at least a defensible reading of the same string).
  const bare = [...q.matchAll(BARE_NUMBER)].pop();
  if (bare) {
    const digits = bare[1] ?? bare[2];
    return {
      name: collapse(q.replace(bare[0], " ")),
      number: Number(digits),
      setTotal: null,
      numberText: null,
      raw: q,
    };
  }

  const prefixed = [...q.matchAll(PREFIXED_NUMBER)].pop();
  if (prefixed) {
    return {
      name: collapse(q.replace(prefixed[0], " ")),
      number: null,
      setTotal: null,
      numberText: prefixed[1],
      raw: q,
    };
  }

  return { name: q, number: null, setTotal: null, numberText: null, raw: q };
}

/** True when the parse found a collector number in any of its three forms. */
export function hasNumberTerm(p: ParsedCardSearch): boolean {
  return p.number != null || p.setTotal != null || p.numberText != null;
}

/**
 * One-line echo of how the box read the query, rendered under the input. The
 * parse is doing something the user did not explicitly ask for, so it has to be
 * visible — silent query rewriting is the kind of magic that reads as a bug the
 * first time it guesses wrong. Returns null when there is nothing to explain.
 */
export function describeCardSearch(p: ParsedCardSearch): string | null {
  if (!hasNumberTerm(p)) return null;
  const numberPart =
    p.numberText != null
      ? `card ${p.numberText}`
      : p.setTotal != null
        ? `card ${p.number}/${p.setTotal}`
        : `card #${p.number}`;
  return p.name ? `Searching “${p.name}”, ${numberPart}` : `Searching ${numberPart}`;
}
