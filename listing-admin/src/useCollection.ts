import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import {
  collectionKeyPart,
  PERSONAL_COLLECTION_TARGET,
  type CollectionTarget,
} from "./activeCollection";

/**
 * User collection hooks — per-finish owned quantities.
 *
 * The whole collection is fetched once under
 * `["user-collection", userId, collectionId]` and shared by the catalog grid,
 * the card detail page, and the "biggest movers in my collection" widget.
 * Writes go through the `collection_adjust_quantity` (personal) /
 * `binder_adjust_quantity` (shared binder) RPCs — atomic delta upserts that
 * return the authoritative new quantity, so rapid stepper clicks and
 * concurrent tabs cannot lose updates.
 *
 * The userId in the query key is mandatory: the TanStack cache is persisted to
 * IndexedDB, and a user-agnostic key would hydrate one user's quantities into
 * another's session on a shared browser. These keys are additionally excluded
 * from persistence in main.tsx.
 *
 * The collectionId is likewise mandatory in the key (collaborative binders,
 * 2026-09-05): without it, switching binders served the previous binder's
 * quantities out of cache. `null` = the caller's personal collection.
 */

export const USER_COLLECTION_QUERY_PREFIX = "user-collection";

export function userCollectionQueryKey(userId: string, collectionId: string | null) {
  return [USER_COLLECTION_QUERY_PREFIX, userId, collectionKeyPart(collectionId)] as const;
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

/**
 * `collectionId` scopes the read to ONE collection. It matters in both
 * directions since binders landed: `user_id` on an item row is the collection
 * OWNER, so a user who owns two binders plus their personal collection gets all
 * three blended into one quantity map without it.
 *
 * Null keeps the historical owner-scoped read. That is the pre-binder
 * behaviour and stays correct for the overwhelming majority (a user with no
 * binders), and it is the only sound thing to do before the membership list has
 * resolved — see `useActiveCollection`.
 */
export async function fetchUserCollection(
  userId: string,
  collectionId: string | null = null,
): Promise<CollectionQuantities> {
  const quantities: CollectionQuantities = {};
  // PostgREST caps responses (default 1000 rows); page until a short page.
  for (let from = 0; ; from += COLLECTION_PAGE_SIZE) {
    let query = supabase
      .from("user_collection_cards")
      .select("pokemon_card_image_id, card_type, quantity");
    // A binder's rows carry the OWNER's user_id, not the caller's, so a
    // collection-scoped read must not also filter on user_id.
    query = collectionId == null
      ? query.eq("user_id", userId)
      : query.eq("collection_id", collectionId);
    const { data, error } = await query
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

export function useCollectionQuantities(
  userId: string | undefined,
  collectionId: string | null = null,
) {
  return useQuery({
    queryKey: userCollectionQueryKey(userId ?? "anonymous", collectionId),
    queryFn: () => fetchUserCollection(userId as string, collectionId),
    enabled: Boolean(userId),
  });
}

/**
 * Postgres error code raised by `binder_adjust_quantity()` when the target
 * turns out to be a personal collection. Recovered from rather than surfaced:
 * see the retry note in `useCollectionAdjust`.
 */
const ERR_PERSONAL_COLLECTION = "ZB042";

export type CollectionAdjustVars = {
  cardId: string;
  cardType: string;
  /** Usually 1 | -1 from the stepper buttons; arbitrary values are supported
   *  for bulk adds (price-paid popover "Skip", CSV import) where more than
   *  one unit is added in a single call. */
  delta: number;
};

type AdjustContext = { previous: CollectionQuantities | undefined };

/**
 * Raw owned-quantity delta for the active collection.
 *
 * `target.binderId` picks the RPC: the personal collection has a
 * get-or-create path (`collection_adjust_quantity`) that a shared binder must
 * NOT go through, and a binder's item rows carry the OWNER's user_id, which
 * only the SECURITY DEFINER `binder_adjust_quantity` can write. Both return the
 * authoritative new quantity, so everything downstream is identical.
 */
export function useCollectionAdjust(
  userId: string | undefined,
  target: CollectionTarget = PERSONAL_COLLECTION_TARGET,
) {
  const queryClient = useQueryClient();
  const { collectionId, binderId } = target;
  const mutationKey = [
    "collection-adjust",
    userId ?? "anonymous",
    collectionKeyPart(collectionId),
  ];

  return useMutation<number, Error, CollectionAdjustVars, AdjustContext>({
    mutationKey,
    mutationFn: async ({ cardId, cardType, delta }) => {
      // Belt-and-braces: the RPC's execute grant already excludes anon; this
      // keeps a raw PostgREST error from surfacing if a logged-out click ever
      // slips past the UI's onRequireAuth interception.
      if (!userId) throw new Error("Sign in to track your collection.");
      const personalCall = () =>
        supabase.rpc("collection_adjust_quantity", {
          p_card_id: cardId,
          p_card_type: cardType,
          p_delta: delta,
        });
      let res = binderId
        ? await supabase.rpc("binder_adjust_quantity", {
            p_collection_id: binderId,
            p_card_id: cardId,
            p_card_type: cardType,
            p_delta: delta,
          })
        : await personalCall();
      // The binder RPC refuses a personal collection outright (ZB042), so this
      // recovers the two cases where `binderId` can be optimistically wrong:
      // a click during the membership-list load window, and a localStorage id
      // written by V1's BinderSwitcher, which stored the personal collection's
      // own id when you picked "My Collection". Costs one extra round trip in
      // exactly those cases and nothing otherwise.
      if (binderId && res.error && (res.error as { code?: string }).code === ERR_PERSONAL_COLLECTION) {
        res = await personalCall();
      }
      if (res.error) throw new Error(res.error.message);
      const qty = typeof res.data === "number" ? res.data : Number(res.data ?? 0);
      return Number.isFinite(qty) ? qty : 0;
    },
    onMutate: async (vars) => {
      if (!userId) return { previous: undefined };
      const key = userCollectionQueryKey(userId, collectionId);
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
      const key = userCollectionQueryKey(userId, collectionId);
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
        userCollectionQueryKey(userId, collectionId),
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
