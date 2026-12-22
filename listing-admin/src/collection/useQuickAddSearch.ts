import { isSingleCard } from "../catalogKind";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { nameSearchPatterns } from "../cardNameSearch";
import { addCollectionLot } from "../useCollectionLots";
import { userCollectionQueryKey } from "../useCollection";
import { userGradedCollectionQueryKey } from "../useGradedCollection";
import {
  collectionKeyPart,
  PERSONAL_COLLECTION_TARGET,
  type CollectionTarget,
} from "../activeCollection";
import { tcgplayerActiveFinishes, type TcgFinish } from "../tcgFinishScope";

/**
 * The holdings search doubles as quick-add: typing a card the collector does
 * NOT own offers to add it (design handoff, "Interactions & behavior").
 *
 * The search box is the only text input on the page, so a collector who types
 * a card they've just pulled expects it to end up in the collection — before
 * this, the list simply went empty and the way in was the catalog on another
 * route.
 *
 * Deliberately narrow: it searches by name only, caps at a handful of results,
 * and never shows a card that is already a holding — a quick-add that offers
 * something you own reads as a bug and invites double-counting.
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
/**
 * `ownedOnly` is the holdings bar's OWNED ONLY toggle: with it on, the search
 * is scoped to the collection and the catalog is never queried at all — the
 * point of the toggle is to stop app-wide cards appearing, so suppressing the
 * fetch (not just the render) is the honest implementation.
 */
export function useQuickAddSearch(
  query: string,
  ownedCardIds: ReadonlySet<string>,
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
      };
    });

  return { candidates, isSearching: enabled && result.isFetching, enabled };
}

export type QuickAddVars = { cardId: string; cardType: TcgFinish };

/**
 * Adds one copy through `collection_add_lot()`.
 *
 * NOT `collection_adjust_quantity()`: a bare quantity bump creates no lot row,
 * which is the exact divergence `collection_backfill_unlotted_lots()` exists to
 * repair. `price_cents` is null because a quick-add records no purchase price —
 * the table trigger then stamps the market value at add, so the holding still
 * yields a cost basis, labelled "(est.)".
 *
 * `target` scopes the write to the active collection (collaborative binders).
 * It is handed to `addCollectionLot` whole — that function, not this one, owns
 * the personal-vs-binder RPC argument, and on a shared binder it surfaces
 * `LOT_BINDER_UNSUPPORTED` rather than silently filing the card in the personal
 * collection. The caches invalidated below are the ACTIVE collection's, keyed by
 * `collectionId`.
 */
export function useQuickAdd(
  userId: string | undefined,
  target: CollectionTarget = PERSONAL_COLLECTION_TARGET,
  /**
   * `caps.canWriteCards` for `target`. Defaults true — the pre-binder
   * behaviour, and the behaviour whenever the membership list hasn't resolved
   * (see `collectionWriteGate.ts`). When false the mutation refuses BEFORE it
   * reaches Postgres: the UI already disables its Add buttons, and this is the
   * backstop so a stray call can't slip past into a write the RPC would only
   * bounce (ZB0xx) after a round trip.
   */
  canWrite = true,
) {
  const qc = useQueryClient();
  const { collectionId } = target;
  return useMutation<void, Error, QuickAddVars>({
    mutationFn: async ({ cardId, cardType }) => {
      if (!canWrite) {
        throw new Error("This collection is read-only, so nothing can be added to it.");
      }
      await addCollectionLot(
        userId ?? "",
        cardId,
        {
          card_type: cardType,
          quantity: 1,
          price_cents: null,
          acquired_at: new Date().toISOString().slice(0, 10),
        },
        target,
      );
    },
    onSuccess: () => {
      if (!userId) return;
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId, collectionId) });
      void qc.invalidateQueries({
        queryKey: userGradedCollectionQueryKey(userId, collectionId),
      });
      // The lots query too, or the new holding renders with no cost basis
      // until a reload: quantities come from the collection key, but the
      // captured market-value-at-add that produces the "(est.)" basis lives in
      // the lots read, which nothing else here invalidates. Caught in the
      // browser — the row appeared instantly but its basis was blank.
      void qc.invalidateQueries({
        queryKey: ["portfolio-valuation-lots", userId, collectionKeyPart(collectionId)],
      });
    },
  });
}
