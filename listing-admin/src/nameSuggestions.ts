/**
 * Header search autocomplete — card-name suggestions for the global search
 * bar (SiteHeader.tsx, desktop AND mobile fields).
 *
 * Backed by the RPC `suggest_card_names(p_term, p_limit)` (anon-callable),
 * which matches on `name_base` — card names with print-run qualifiers
 * ("(National Championships) [Staff]") already stripped server-side, singles
 * only — and returns rows already ordered: start-of-word matches first, and
 * when NOTHING matches that way, fuzzy matches instead (never both at once —
 * see the "Did you mean" note on SearchSuggestionNotice's sibling in
 * SiteHeader.tsx, which is what disclosure exists for).
 *
 * Picking a suggestion searches `name_base` for an EXACT match
 * (`/search?q=<name>&exact=1` — see pokemonDashboardGridFetch.ts's
 * `exactName`), which is why `card_count` is the number of singles that exact
 * pick will return — showing it on the row is what tells the user "19 cards"
 * rather than "19 of however many partially match".
 */

import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/** Below this length a suggestion is a guess, not a lookup — mirrors the omnibox's own MIN_RELEVANCE_NAME_LENGTH gate. */
export const NAME_SUGGESTION_MIN_LENGTH = 3;

export const NAME_SUGGESTION_LIMIT = 8;

/** Waits for a typing pause before asking the RPC — far shorter than the header's
 *  300ms /search routing debounce, since this is a cheap, purely-local dropdown. */
const NAME_SUGGESTION_DEBOUNCE_MS = 150;

export const NAME_SUGGESTION_QUERY_PREFIX = "name-suggestions";

export type NameSuggestionMatchKind = "prefix" | "fuzzy";

export type NameSuggestionRow = {
  display_name: string;
  card_count: number;
  match_kind: NameSuggestionMatchKind;
};

/** True once a term is worth asking the RPC about. */
export function nameSuggestionsEligible(term: string): boolean {
  return term.trim().length >= NAME_SUGGESTION_MIN_LENGTH;
}

/** "Pikachu ex (19)" — the one place this label is formatted. */
export function formatNameSuggestion(name: string, count: number): string {
  return `${name} (${count})`;
}

async function fetchNameSuggestions(term: string): Promise<NameSuggestionRow[]> {
  const { data, error } = await supabase.rpc("suggest_card_names", {
    p_term: term,
    p_limit: NAME_SUGGESTION_LIMIT,
  } as never);
  if (error) throw error;
  return (data ?? []) as NameSuggestionRow[];
}

/**
 * Debounced suggestions for `term`. Disabled below NAME_SUGGESTION_MIN_LENGTH.
 * `placeholderData: keepPreviousData` keeps the last non-empty list on screen
 * across the debounce window and between keystrokes, rather than flashing an
 * empty dropdown on every character.
 */
export function useNameSuggestions(term: string) {
  const trimmed = term.trim();
  const [debounced, setDebounced] = useState(trimmed);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(trimmed), NAME_SUGGESTION_DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [trimmed]);
  const enabled = nameSuggestionsEligible(debounced);
  return useQuery({
    queryKey: [NAME_SUGGESTION_QUERY_PREFIX, debounced],
    enabled,
    queryFn: () => fetchNameSuggestions(debounced),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
