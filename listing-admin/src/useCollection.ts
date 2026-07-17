import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * User collection hooks — per-finish owned quantities.
 *
 * The whole collection is fetched once under `["user-collection", userId]` and
 * shared by the catalog grid, the card detail page, and (later) the
 * "biggest movers in my collection" widget. Writes go through the
 * `collection_adjust_quantity` RPC (atomic delta upsert; returns the
 * authoritative new quantity) so rapid stepper clicks and concurrent tabs
 * cannot lose updates.
 *
 * The userId in the query key is mandatory: the TanStack cache is persisted to
 * IndexedDB, and a user-agnostic key would hydrate one user's quantities into
 * another's session on a shared browser. These keys are additionally excluded
 * from persistence in main.tsx.
 */

export const USER_COLLECTION_QUERY_PREFIX = "user-collection";

export function userCollectionQueryKey(userId: string) {
  return [USER_COLLECTION_QUERY_PREFIX, userId] as const;
}

/** Mirrors the `compKey()` idiom in PokemonDashboard. */
export function collectionKey(cardId: string, cardType: string): string {
  return `${cardId}::${cardType}`;
}

/** Owned quantities keyed by `collectionKey(cardId, cardType)`. */
export type CollectionQuantities = Record<string, number>;

type CollectionCardRow = {
  pokemon_card_image_id: string;
  card_type: string;
  quantity: number;
};

const COLLECTION_PAGE_SIZE = 1000;

export async function fetchUserCollection(
  userId: string,
): Promise<CollectionQuantities> {
  const quantities: CollectionQuantities = {};
  // PostgREST caps responses (default 1000 rows); page until a short page.
  for (let from = 0; ; from += COLLECTION_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("user_collection_cards")
      .select("pokemon_card_image_id, card_type, quantity")
      .eq("user_id", userId)
      .order("id", { ascending: true })
      .range(from, from + COLLECTION_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as CollectionCardRow[];
    for (const row of rows) {
      if (row.quantity > 0) {
        quantities[collectionKey(row.pokemon_card_image_id, row.card_type)] =
          row.quantity;
      }
    }
    if (rows.length < COLLECTION_PAGE_SIZE) break;
  }
  return quantities;
}

export function useCollectionQuantities(userId: string | undefined) {
  return useQuery({
    queryKey: userCollectionQueryKey(userId ?? "anonymous"),
    queryFn: () => fetchUserCollection(userId as string),
    enabled: Boolean(userId),
  });
}

export type CollectionAdjustVars = {
  cardId: string;
  cardType: string;
  /** Usually 1 | -1 from the stepper buttons; arbitrary values are supported
   *  for bulk adds (price-paid popover "Skip", CSV import) where more than
   *  one unit is added in a single call. */
  delta: number;
};

type AdjustContext = { previous: CollectionQuantities | undefined };

export function useCollectionAdjust(userId: string | undefined) {
  const queryClient = useQueryClient();
  const mutationKey = ["collection-adjust", userId ?? "anonymous"];

  return useMutation<number, Error, CollectionAdjustVars, AdjustContext>({
    mutationKey,
    mutationFn: async ({ cardId, cardType, delta }) => {
      // Belt-and-braces: the RPC's execute grant already excludes anon; this
      // keeps a raw PostgREST error from surfacing if a logged-out click ever
      // slips past the UI's onRequireAuth interception.
      if (!userId) throw new Error("Sign in to track your collection.");
      const { data, error } = await supabase.rpc("collection_adjust_quantity", {
        p_card_id: cardId,
        p_card_type: cardType,
        p_delta: delta,
      });
      if (error) throw new Error(error.message);
      const qty = typeof data === "number" ? data : Number(data ?? 0);
      return Number.isFinite(qty) ? qty : 0;
    },
    onMutate: async (vars) => {
      if (!userId) return { previous: undefined };
      const key = userCollectionQueryKey(userId);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<CollectionQuantities>(key);
      queryClient.setQueryData<CollectionQuantities>(key, (old) => {
        const next = { ...(old ?? {}) };
        const k = collectionKey(vars.cardId, vars.cardType);
        const qty = Math.max(0, (next[k] ?? 0) + vars.delta);
        if (qty === 0) delete next[k];
        else next[k] = qty;
        return next;
      });
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (!userId) return;
      const key = userCollectionQueryKey(userId);
      if (context?.previous !== undefined) {
        queryClient.setQueryData(key, context.previous);
      } else {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
    onSuccess: (newQty, vars) => {
      if (!userId) return;
      // Reconcile with the authoritative server quantity only when this is the
      // last in-flight adjustment for this card+finish, so out-of-order
      // responses from rapid clicks cannot regress the displayed count.
      // (The current mutation still counts as pending inside onSuccess.)
      const inFlight = queryClient.isMutating({
        mutationKey,
        predicate: (m) => {
          const v = m.state.variables as CollectionAdjustVars | undefined;
          return v?.cardId === vars.cardId && v?.cardType === vars.cardType;
        },
      });
      if (inFlight > 1) return;
      queryClient.setQueryData<CollectionQuantities>(
        userCollectionQueryKey(userId),
        (old) => {
          const next = { ...(old ?? {}) };
          const k = collectionKey(vars.cardId, vars.cardType);
          if (newQty <= 0) delete next[k];
          else next[k] = newQty;
          return next;
        },
      );
    },
  });
}
