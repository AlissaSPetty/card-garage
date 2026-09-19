/**
 * The catalog's rarity vocabulary (fuzzy search, phase 5).
 *
 * ONE read (`list_pokemon_card_rarities()`, migration 20261066000000) serving
 * TWO consumers, which is why this is its own module rather than living inside
 * either of them:
 *
 *   1. the toolbar's Rarity filter options (catalogFilters.tsx), and
 *   2. the closed vocabulary that rarity ROUTING matches typed words against
 *      before moving them to the rarity column (cardNameSearch.ts).
 *
 * They must be the same list. If the dropdown offered a value the matcher did
 * not know, typing that exact value would fail while picking it worked — the
 * app contradicting itself about its own catalog.
 *
 * SINGLES ONLY, enforced in SQL: sealed rows carry blank / "Code Card" /
 * "Promo" rarity, so a rarity filter in sealed mode is guaranteed to be empty
 * or meaningless. Sealed surfaces render no Rarity control and pass an empty
 * index to the matcher.
 */

import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { EMPTY_RARITY_INDEX, buildRarityIndex, type RarityIndex } from "./cardNameSearch";

export { EMPTY_RARITY_INDEX, buildRarityIndex, type RarityIndex } from "./cardNameSearch";

export type CardRarityOption = {
  /** The canonical catalog spelling — what the `.in('rarity', …)` filter uses. */
  rarity: string;
  /** How many singles carry it. Shown beside the option; also the RPC's sort. */
  cardCount: number;
};

export type CardRarityVocabulary = {
  /** Options in the RPC's order: most common first. */
  options: CardRarityOption[];
  /** The same values, pre-tokenized for routing. */
  index: RarityIndex;
};

export const EMPTY_RARITY_VOCABULARY: CardRarityVocabulary = {
  options: [],
  index: EMPTY_RARITY_INDEX,
};

export const CARD_RARITIES_QUERY_KEY = ["card-rarities"] as const;

/**
 * Never throws: a failed vocabulary read should cost the toolbar its Rarity
 * dropdown and the rescue its routing, not replace the catalog with an error.
 * Both callers degrade to exactly their pre-phase-5 behaviour.
 */
export async function fetchCardRarities(): Promise<CardRarityVocabulary> {
  try {
    const { data, error } = await supabase.rpc("list_pokemon_card_rarities");
    if (error) return EMPTY_RARITY_VOCABULARY;
    const options: CardRarityOption[] = [];
    for (const row of (data ?? []) as { rarity?: unknown; card_count?: unknown }[]) {
      const rarity = typeof row?.rarity === "string" ? row.rarity.trim() : "";
      if (!rarity) continue;
      const n = Number(row?.card_count);
      options.push({ rarity, cardCount: Number.isFinite(n) ? n : 0 });
    }
    return { options, index: buildRarityIndex(options.map((o) => o.rarity)) };
  } catch {
    return EMPTY_RARITY_VOCABULARY;
  }
}

/**
 * Cached hard: the value set changes only when a new era's rarity is ingested,
 * which is a nightly-catalog event, not a per-session one.
 *
 * Like the alias table and unlike the collection/billing keys, this is public
 * product vocabulary and is deliberately NOT in main.tsx's IndexedDB exclusion
 * list — persisting 28 strings warms both the toolbar and the rescue path and
 * leaks nothing.
 */
export function useCardRarities(enabled = true) {
  return useQuery({
    queryKey: CARD_RARITIES_QUERY_KEY,
    enabled,
    staleTime: 1000 * 60 * 60 * 12,
    gcTime: 1000 * 60 * 60 * 24,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: fetchCardRarities,
  });
}
