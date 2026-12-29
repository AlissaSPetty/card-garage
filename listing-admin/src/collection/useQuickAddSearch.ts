import { isSingleCard } from "../catalogKind";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { nameSearchPatterns } from "../cardNameSearch";
import { tcgplayerActiveFinishes, type TcgFinish } from "../tcgFinishScope";

/**
 * Searching your own cards also offers the ones you don't have yet, so a card
 * you just pulled can be added from the same box. By name only, a handful of
 * results, and never something you already own.
 */

/** Minimum characters before searching — shorter prefixes match half the catalog. */
export const QUICK_ADD_MIN_CHARS = 3;

/** Results offered. Small on purpose: this is an accelerator, not a catalog. */
export const QUICK_ADD_LIMIT = 5;

const SEARCH_DEBOUNCE_MS = 350;

export type QuickAddCandidate = {
  id: string;
  name: string;
  cardNumber: string | null;
  cardSet: string | null;
  series: string | null;
  imageUrl: string | null;
  priceCents: number | null;
  /** Finishes this card actually prints in — the add needs one. */
  finishes: TcgFinish[];
  isSealed: boolean;
  /** The catalog row, ready for `openAdd`. */
  card: CardRow;
};

type CardRow = {
  id: string;
  name: string;
  card_number: string | null;
  card_set: string | null;
  series: string | null;
  rarity: string | null;
  image_url: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
};

const SELECT =
  "id, name, card_number, card_set, series, rarity, image_url, tcgplayer_price_cents, tcgplayer_prices_by_finish";

export function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

/**
 * Catalog matches for `query` that are not already owned.
 *
 * `ownedCardIds` filters in the CLIENT, not with a `not.in` filter: an owned-id
 * list is unbounded and would blow the URL length limit exactly the way the
 * catalog grid's owned filter did (see `idChunks.ts`). Over-fetching a few rows
 * and dropping them here costs nothing at this result size.
 */
export function useQuickAddSearch(
  query: string,
  ownedCardIds: ReadonlySet<string>,
  /** Only your own cards: the catalog is never asked. */
  ownedOnly = false,
) {
  const debouncedQuery = useDebounced(query.trim(), SEARCH_DEBOUNCE_MS);
  // Tokenized word-boundary match (cardNameSearch.ts), not one contains
  // pattern: a collector typing a card they just pulled writes "mr mime", not
  // "Mr. Mime", and the phrase match returned nothing for it.
  const patterns = nameSearchPatterns(debouncedQuery);
  const enabled =
    !ownedOnly && debouncedQuery.length >= QUICK_ADD_MIN_CHARS && patterns != null;

  const result = useQuery({
    queryKey: ["collection-quick-add", debouncedQuery],
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<CardRow[]> => {
      let q = supabase.from("pokemon_card_images").select(SELECT);
      // One filter per token on the same column — PostgREST ANDs them.
      for (const pat of patterns ?? []) q = q.filter("name", "imatch", pat);
      const { data, error } = await q
        // Over-fetch: some of these are filtered out as already-owned below.
        .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
        .limit(QUICK_ADD_LIMIT * 4);
      if (error) throw new Error(error.message);
      return (data ?? []) as CardRow[];
    },
  });

  const candidates: QuickAddCandidate[] = (result.data ?? [])
    .filter((row) => !ownedCardIds.has(row.id))
    .slice(0, QUICK_ADD_LIMIT)
    .map((row) => {
      const isSealed = !isSingleCard(row);
      const finishes = tcgplayerActiveFinishes(row);
      return {
        id: row.id,
        name: row.name,
        cardNumber: row.card_number,
        cardSet: row.card_set,
        series: row.series,
        imageUrl: row.image_url,
        priceCents: row.tcgplayer_price_cents,
        // Sealed product has no finish; the collection stores it as "Normal".
        finishes: isSealed ? ["Normal"] : finishes.length > 0 ? finishes : ["Normal"],
        isSealed,
        card: row,
      };
    });

  return { candidates, isSearching: enabled && result.isFetching, enabled };
}
