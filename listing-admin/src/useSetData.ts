import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useActiveCollection } from "./activeCollection";
import { chunkedIn } from "./idChunks";
import { fetchNewestDefaultGridGroupFilters } from "./newestDefaultFilters";
import { fetchBoxesForSets, fetchCardsForSet } from "./pokemonDashboardGridFetch";
import { ownedBySet, type OwnedRow } from "./setProgress";
import { supabase } from "./supabaseClient";
import { USER_COLLECTION_QUERY_PREFIX, useCollectionQuantities } from "./useCollection";
import { useGradedCollectionQuantities } from "./useGradedCollection";

/** The newest main set's name. Shares index.html's early request, so Home paints fast. */
export function useNewestSetName() {
  return useQuery({
    queryKey: ["newest-set"],
    staleTime: 1000 * 60 * 15,
    queryFn: async (): Promise<string | null> => {
      const rows = (await fetchNewestDefaultGridGroupFilters()) as { card_set?: unknown }[] | null;
      const name = Array.isArray(rows) ? rows[0]?.card_set : null;
      return typeof name === "string" && name.trim() ? name.trim() : null;
    },
  });
}

/** Every card on a set's checklist, in card-number order. */
export function useSetCards(cardSet: string | null | undefined) {
  return useQuery({
    queryKey: ["set-cards", cardSet],
    enabled: Boolean(cardSet),
    staleTime: 1000 * 60 * 5,
    queryFn: () => fetchCardsForSet({ card_set: cardSet! }),
  });
}

export function useSetBoxes(cardSets: readonly string[]) {
  return useQuery({
    queryKey: ["set-boxes", ...cardSets],
    enabled: cardSets.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: () => fetchBoxesForSets(cardSets),
  });
}

/** Ids in the active binder: raw and graded copies, each card once. */
export function useOwnedIds(userId: string | undefined) {
  const { collectionId } = useActiveCollection(userId);
  const raw = useCollectionQuantities(userId, collectionId);
  const graded = useGradedCollectionQuantities(userId, collectionId);
  const ids = useMemo(() => {
    const seen = new Set<string>();
    for (const q of [raw.data, graded.data]) {
      for (const [key, n] of Object.entries(q ?? {})) if (n > 0) seen.add(key.split("::")[0]);
    }
    return [...seen].sort();
  }, [raw.data, graded.data]);
  return {
    ids,
    isPending: Boolean(userId) && (raw.isPending || graded.isPending),
    isError: raw.isError || graded.isError,
    refetch: () => {
      void raw.refetch();
      void graded.refetch();
    },
  };
}

/**
 * Start of a list's query key. "Have" and "Missing" lists say what someone owns, so they
 * go under the collection prefix, which is never saved to the device (main.tsx).
 */
export function listKey(name: string, owned: "all" | "have" | "missing"): string[] {
  return owned === "all" ? [name] : [USER_COLLECTION_QUERY_PREFIX, name];
}

/** What the active binder holds, set by set. */
export function useOwnedBySet(userId: string | undefined) {
  const owned = useOwnedIds(userId);
  const rows = useQuery({
    queryKey: [USER_COLLECTION_QUERY_PREFIX, "set-rows", owned.ids.join(",")],
    enabled: owned.ids.length > 0,
    staleTime: 1000 * 60 * 30,
    queryFn: () =>
      chunkedIn<OwnedRow>(owned.ids, async (chunk, from, to) => {
        const { data, error } = await supabase
          .from("pokemon_card_images")
          .select("id, card_set, card_number, rarity, name")
          .in("id", chunk)
          .order("id")
          .range(from, to);
        if (error) throw new Error(error.message);
        return (data ?? []) as OwnedRow[];
      }),
  });
  const bySet = useMemo(() => ownedBySet(rows.data ?? []), [rows.data]);
  return {
    bySet,
    isPending: owned.isPending || (owned.ids.length > 0 && rows.isPending),
    isError: owned.isError || rows.isError,
  };
}
