/**
 * Header search autocomplete — name suggestions for the global search bar
 * (SiteHeader.tsx, desktop AND mobile fields), in two sections: Cards, then
 * Sealed products.
 *
 * Backed by the RPC `suggest_search_names(p_term, p_per_kind)` (anon-callable,
 * migration 20261113000000). Per kind it answers from the same first tier
 * /search's ladder would: names containing the typed term as a phrase
 * ("phrase", /search tier 0) — else every typed word starts a word of the name
 * ("prefix") — else, sealed only, the card_search_alias-expanded term
 * ("alias": "surging sparks etb"). Only when NEITHER kind matched any of
 * those does it return fuzzy matches (labelled "Did you mean" in the UI), so
 * a sealed-only phrase like "booster bundle" never drags in a fuzzy Cards
 * section. Names are CASE-FOLDED: "Charizard
 * ex" and "Charizard EX" are one suggestion whose count is the sum (an explicit
 * operator reversal of 20261083000000's case-significant rule).
 *
 * Picking a suggestion searches `/search?q=<name>&exact=1&tab=cards|sealed`,
 * which filters the picked section on the same case-folded key the RPC
 * counted (`name_base_lc` for cards, `name_lc` for sealed — see
 * pokemonDashboardGridFetch.ts `exactNameKey`), so `card_count` is what that
 * pick returns. `kind_total` (matches in that kind) drives "View more".
 */

import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { setDisplayName } from "./setKinds";

/** Below this length a suggestion is a guess, not a lookup — mirrors the omnibox's own MIN_RELEVANCE_NAME_LENGTH gate. */
export const NAME_SUGGESTION_MIN_LENGTH = 3;

/** Names shown per section; a section with more matches gets a "View more" row. */
export const NAME_SUGGESTION_PER_KIND = 5;

/** Waits for a typing pause before asking the RPC — far shorter than the header's
 *  300ms /search routing debounce, since this is a cheap, purely-local dropdown. */
const NAME_SUGGESTION_DEBOUNCE_MS = 150;

export const NAME_SUGGESTION_QUERY_PREFIX = "name-suggestions";

export type NameSuggestionMatchKind = "phrase" | "prefix" | "alias" | "fuzzy";

/** The /search tab a suggestion section maps to. */
export type NameSuggestionSection = "cards" | "sealed";

export type NameSuggestionRow = {
  display_name: string;
  card_count: number;
  match_kind: NameSuggestionMatchKind;
};

/** Raw RPC row. */
type SuggestSearchNamesRow = NameSuggestionRow & {
  kind: "card" | "sealed";
  kind_total: number;
};

export type GroupedNameSuggestions = {
  cards: NameSuggestionRow[];
  sealed: NameSuggestionRow[];
  /** Total matches per kind (>= the rows shown) — "View more" when > shown. */
  cardsTotal: number;
  sealedTotal: number;
};

export const EMPTY_NAME_SUGGESTIONS: GroupedNameSuggestions = {
  cards: [],
  sealed: [],
  cardsTotal: 0,
  sealedTotal: 0,
};

/** Splits the RPC's flat, already-ordered rows into the two sections. */
export function groupNameSuggestions(rows: readonly SuggestSearchNamesRow[]): GroupedNameSuggestions {
  const out: GroupedNameSuggestions = { cards: [], sealed: [], cardsTotal: 0, sealedTotal: 0 };
  for (const r of rows) {
    const row: NameSuggestionRow = {
      display_name: r.display_name,
      card_count: r.card_count,
      match_kind: r.match_kind,
    };
    if (r.kind === "card") {
      out.cards.push(row);
      out.cardsTotal = Math.max(out.cardsTotal, r.kind_total ?? 0, out.cards.length);
    } else if (r.kind === "sealed") {
      out.sealed.push(row);
      out.sealedTotal = Math.max(out.sealedTotal, r.kind_total ?? 0, out.sealed.length);
    }
  }
  return out;
}

/** True when a section has more matches than the dropdown shows. */
export function sectionHasMore(rows: readonly NameSuggestionRow[], total: number): boolean {
  return total > NAME_SUGGESTION_PER_KIND && total > rows.length;
}

/** True once a term is worth asking the RPC about. */
export function nameSuggestionsEligible(term: string): boolean {
  return term.trim().length >= NAME_SUGGESTION_MIN_LENGTH;
}

/** "Pikachu ex (19)" — the one place this label is formatted. */
export function formatNameSuggestion(name: string, count: number): string {
  return `${name} (${count})`;
}

async function fetchNameSuggestions(term: string): Promise<GroupedNameSuggestions> {
  const { data, error } = await supabase.rpc("suggest_search_names", {
    p_term: term,
    p_per_kind: NAME_SUGGESTION_PER_KIND,
  } as never);
  if (error) throw error;
  return groupNameSuggestions((data ?? []) as SuggestSearchNamesRow[]);
}

/**
 * Debounced suggestions for `term`. Disabled below NAME_SUGGESTION_MIN_LENGTH.
 * `placeholderData: keepPreviousData` keeps the last list on screen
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

/** Picture and line under each suggested name. */
export type SuggestionArt = { imageUrl: string | null; sub: string };

export const suggestionArtKey = (section: NameSuggestionSection, name: string) =>
  `${section}:${name.trim().replace(/\s+/g, " ").toLowerCase()}`;

type ArtRow = { key: string; image_url: string | null; card_set: string | null };

async function fetchArtRows(section: NameSuggestionSection, names: string[]): Promise<ArtRow[]> {
  // Same case-folded key the RPC counted and a pick filters on.
  const column = section === "cards" ? "name_base_lc" : "name_lc";
  let q = supabase
    .from(section === "cards" ? "pokemon_card_images_with_market_activity" : "pokemon_sealed_products_browse")
    .select(`key:${column}, image_url, card_set`)
    .in(column, names.map((n) => n.trim().replace(/\s+/g, " ").toLowerCase()));
  if (section === "cards") q = q.eq("is_single", true);
  const { data, error } = await q.order("set_release_date", { ascending: false, nullsFirst: false }).limit(200);
  if (error) throw error;
  return (data ?? []) as unknown as ArtRow[];
}

/** Art and set for the names on screen. A nicety: the list works without it. */
export function useSuggestionArt(grouped: GroupedNameSuggestions) {
  const cards = grouped.cards.map((r) => r.display_name);
  const sealed = grouped.sealed.map((r) => r.display_name);
  return useQuery({
    queryKey: [NAME_SUGGESTION_QUERY_PREFIX, "art", cards, sealed],
    enabled: cards.length + sealed.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const out = new Map<string, SuggestionArt>();
      for (const [section, names, rows] of [
        ["cards", cards, grouped.cards],
        ["sealed", sealed, grouped.sealed],
      ] as const) {
        if (names.length === 0) continue;
        const found = await fetchArtRows(section, names);
        for (const row of rows) {
          const key = suggestionArtKey(section, row.display_name);
          const mine = found.filter((f) => suggestionArtKey(section, f.key) === key);
          if (mine.length === 0) continue;
          const sets = new Set(mine.map((f) => f.card_set));
          const set = sets.size === 1 && mine[0].card_set ? setDisplayName(mine[0].card_set) : null;
          const count = `${row.card_count} ${row.card_count === 1 ? "card" : "cards"}`;
          out.set(key, {
            imageUrl: mine.find((f) => f.image_url)?.image_url ?? null,
            sub: section === "sealed" ? (set ?? "") : set ? `${count} in ${set}` : count,
          });
        }
      }
      return out;
    },
  });
}
