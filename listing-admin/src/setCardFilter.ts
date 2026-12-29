/**
 * Client-side search + sort for a set-scoped card grid.
 *
 * SetCompletionPage.tsx (`/set`) already loads EVERY card in the set at once —
 * it has to, to compute completion — so, unlike the server-paginated dashboard
 * and /search grids, its search and sort run over the rows already in memory.
 * This module is the pure core of that: it reuses the SAME omnibox parse the
 * dashboard/search boxes use (`parseCardSearchQuery`) and the SAME name
 * tokenizer (`nameSearchTokens`), applied client-side, so a name-or-number
 * search on the set page behaves the way it does everywhere else.
 *
 * Pure — no Supabase, no React.
 */

import {
  hasNumberTerm,
  parseCardSearchQuery,
  type ParsedCardSearch,
} from "./cardSearchQuery";
import { nameSearchTokens } from "./cardNameSearch";
import type { CardSortOption } from "./pokemonDashboardGridFetch";

/** Card-number order is the default — the printed order a set is filled in. */

/** The minimum shape the filter/sort needs from a card row. */
export type SetGridCard = {
  name: string;
  card_number: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_card_max_abs_price_delta_cents?: number | null;
};

/**
 * The numeric part before the "/" of a printed collector number — "199/165" →
 * 199, "004/102" → 4, "TG12" → 12 (letters stripped, mirroring the view's
 * derived `card_number_sort_primary`). Null when there are no digits.
 */
export function cardNumberPrimaryValue(cardNumber: string | null): number | null {
  if (!cardNumber) return null;
  const before = cardNumber.split("/")[0] ?? "";
  const digits = before.replace(/\D/g, "");
  if (!digits) return null;
  const n = parseInt(digits, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * The numeric part after the "/" — the set's base size ("199/165" → 165).
 * Mirrors the view's `card_number_sort_secondary`. Null when the printed number
 * has no "/" or no digits after it.
 */
export function cardNumberSecondaryValue(cardNumber: string | null): number | null {
  if (!cardNumber) return null;
  const parts = cardNumber.split("/");
  if (parts.length < 2) return null;
  const digits = (parts[1] ?? "").replace(/\D/g, "");
  if (!digits) return null;
  const n = parseInt(digits, 10);
  return Number.isFinite(n) ? n : null;
}

/** Every name token must appear in the card name (case-insensitive). */
function matchesName(name: string, term: string): boolean {
  const tokens = nameSearchTokens(term);
  if (tokens.length === 0) return true;
  const hay = name.toLowerCase();
  return tokens.every((t) => hay.includes(t));
}

/**
 * Whether a card matches a parsed omnibox query. Mirrors the server semantics
 * in `fetchPokemonDashboardGrid`: the residual name is a tokenized match, a
 * bare/slash number is an EXACT match on the derived primary/secondary values,
 * and a letter-prefixed number ("TG12") is a substring on the printed string.
 */
export function matchesSetCardSearch(
  card: SetGridCard,
  parsed: ParsedCardSearch,
): boolean {
  if (parsed.name && !matchesName(card.name, parsed.name)) return false;
  if (parsed.number != null && cardNumberPrimaryValue(card.card_number) !== parsed.number) {
    return false;
  }
  if (
    parsed.setTotal != null &&
    cardNumberSecondaryValue(card.card_number) !== parsed.setTotal
  ) {
    return false;
  }
  if (parsed.numberText != null) {
    const printed = (card.card_number ?? "").toLowerCase();
    if (!printed.includes(parsed.numberText.toLowerCase())) return false;
  }
  return true;
}

/** Filters a set's cards by the omnibox search term. Empty term → unchanged. */
export function filterSetCards<T extends SetGridCard>(
  cards: readonly T[],
  search: string,
): T[] {
  const parsed = parseCardSearchQuery(search);
  if (!parsed.name && !hasNumberTerm(parsed)) return cards.slice();
  return cards.filter((c) => matchesSetCardSearch(c, parsed));
}

// Price comparison with NULLS LAST in BOTH directions (an unpriced card is not
// "cheapest" nor "priciest" — it goes to the end either way), tie-broken by
// name so the order is stable.
function cmpPrice(a: SetGridCard, b: SetGridCard, ascending: boolean): number {
  const pa = a.tcgplayer_price_cents;
  const pb = b.tcgplayer_price_cents;
  if (pa == null && pb == null) return a.name.localeCompare(b.name);
  if (pa == null) return 1;
  if (pb == null) return -1;
  if (pa !== pb) return ascending ? pa - pb : pb - pa;
  return a.name.localeCompare(b.name);
}

/**
 * Sorts a set's cards.
 *
 * The input is assumed to already be in card-number ascending order — that is
 * how `fetchCardsForSet` returns it (ORDER BY card_number_sort_primary,
 * _secondary, name), and it is the canonical order the two card-number sorts
 * key off. So `card_number_asc` keeps the input order and `card_number_desc`
 * reverses it, without re-parsing every printed number (which would risk
 * diverging from the server's derived sort columns). Name and price sort by
 * their fields. Anything else (`relevance`, the implicit `card_number`) leaves
 * the card-number order in place.
 */
export function sortSetCards<T extends SetGridCard>(
  cards: readonly T[],
  sort: CardSortOption,
): T[] {
  const rows = cards.slice();
  switch (sort) {
    case "name_asc":
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    case "name_desc":
      return rows.sort((a, b) => b.name.localeCompare(a.name));
    case "price_low":
      return rows.sort((a, b) => cmpPrice(a, b, true));
    case "price_high":
      return rows.sort((a, b) => cmpPrice(a, b, false));
    case "move_high":
    case "move_low": {
      const size = (c: SetGridCard) => c.tcgplayer_card_max_abs_price_delta_cents;
      return rows.sort((a, b) => {
        const [x, y] = [size(a), size(b)];
        if (x == null || y == null) return Number(x == null) - Number(y == null);
        return sort === "move_low" ? x - y : y - x;
      });
    }
    case "card_number_desc":
      return rows.reverse();
    default:
      // card_number_asc, card_number, relevance — already card-number ascending.
      return rows;
  }
}

/** Filter then sort — the whole client-side pipeline for a set grid. */
export function filterAndSortSetCards<T extends SetGridCard>(
  cards: readonly T[],
  opts: { search: string; sort: CardSortOption },
): T[] {
  return sortSetCards(filterSetCards(cards, opts.search), opts.sort);
}
