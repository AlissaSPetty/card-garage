/**
 * Sealed-product nomenclature: a collector's abbreviation -> the words
 * TCGplayer actually puts in the product name (fuzzy search, phase 4).
 *
 * `surging sparks etb` is the query none of the earlier phases can reach. The
 * relaxation ladder tries the phrase, then each token as a whole word, then as
 * a prefix — all empty, because no product is NAMED "etb". Typo correction
 * then correctly refuses it: `etb` IS a real catalog token (2 product names
 * contain it literally). It is not a misspelling; it is an ABBREVIATION, and
 * no amount of fuzzy matching reaches one — "etb" and "elite trainer box"
 * share no trigrams. The only thing that knows they mean the same is a person,
 * which is why the table (`card_search_alias`, migration 20261067000000) is
 * hand-curated and must stay that way.
 *
 * ── WHERE THIS APPLIES ───────────────────────────────────────────────────────
 * Tier 3 ONLY — the ladder's rescue stage, reached solely when tiers 0-2 have
 * already returned nothing (useSearchLadder.ts). NEVER as a pre-pass over
 * every query: expanding unconditionally would break the ladder's load-bearing
 * guarantee that a query which works today keeps its exact result set, and
 * would punish the person who meant `pc` literally (one product really is
 * named that). Because rescue only runs against an already-empty grid, a WRONG
 * expansion costs the user nothing — they had zero results either way.
 */

import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import {
  EMPTY_ALIAS_INDEX,
  buildAliasIndex,
  type SearchAlias,
  type SearchAliasIndex,
} from "./cardNameSearch";

// Re-exported so callers have one import for "aliases", while the pure
// matching stays in the dependency-free module that owns tokenization.
export {
  EMPTY_ALIAS_INDEX,
  buildAliasIndex,
  expandAliases,
  type AliasExpansion,
  type SearchAlias,
  type SearchAliasIndex,
} from "./cardNameSearch";

export const SEARCH_ALIAS_QUERY_KEY = ["card-search-aliases"] as const;

/**
 * Reads the whole table — it is a handful of curated rows, and a per-query
 * lookup would be a round trip on the one path that is already three round
 * trips deep.
 *
 * Never throws: an alias fetch that fails should cost the rescue its
 * vocabulary, not replace an empty grid with an error. The caller falls back
 * to typo correction alone.
 */
export async function fetchSearchAliases(): Promise<SearchAliasIndex> {
  try {
    const { data, error } = await supabase.from("card_search_alias").select("alias, expansion");
    if (error) return EMPTY_ALIAS_INDEX;
    return buildAliasIndex((data ?? []) as SearchAlias[]);
  } catch {
    return EMPTY_ALIAS_INDEX;
  }
}

/**
 * The alias table, cached hard: it changes only when an operator INSERTs a row.
 *
 * DELIBERATELY NOT in main.tsx's IndexedDB exclusion list. That list exists for
 * data that must not sit in a shared browser's storage — share tokens, member
 * emails, billing periods. This is public product vocabulary that anon can
 * already SELECT; persisting it is a small win (the rescue path works from a
 * warm cache on the next visit) and leaks nothing.
 */
export function useSearchAliases(enabled = true) {
  return useQuery({
    queryKey: SEARCH_ALIAS_QUERY_KEY,
    enabled,
    staleTime: 1000 * 60 * 60 * 12,
    gcTime: 1000 * 60 * 60 * 24,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: fetchSearchAliases,
  });
}
