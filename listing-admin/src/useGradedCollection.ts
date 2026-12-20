import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import {
  collectionKeyPart,
  PERSONAL_COLLECTION_TARGET,
  type CollectionTarget,
} from "./activeCollection";

/**
 * Graded collection hooks (graded-cards plan Phase 4) — owned graded copies
 * per (card, grading company, grade), backed by `user_graded_cards` and the
 * `graded_collection_adjust_quantity` RPC (personal) /
 * `binder_graded_adjust_quantity` RPC (shared binder, 20261115000000).
 * Mirrors useCollection.ts exactly;
 * the two tables/keyspaces are deliberately separate so raw-collection code
 * paths carry zero graded regression surface.
 *
 * Query keys are user-scoped and excluded from IDB persistence in main.tsx,
 * same as `user-collection`.
 */

export const USER_GRADED_COLLECTION_QUERY_PREFIX = "user-graded-collection";

export function userGradedCollectionQueryKey(userId: string, collectionId: string | null) {
  return [
    USER_GRADED_COLLECTION_QUERY_PREFIX,
    userId,
    collectionKeyPart(collectionId),
  ] as const;
}

/** Postgres error code `binder_graded_adjust_quantity()` raises on a personal
 *  target — see the retry note in `useGradedCollectionAdjust`. */
const ERR_PERSONAL_COLLECTION = "ZB042";

/**
 * Map key for a graded holding. The `GRADED` sentinel segment can never
 * collide with `collectionKey()`'s `cardId::finish` format — finishes are
 * market_rss_card_type enum values, never the literal "GRADED".
 */
export function gradedKey(cardId: string, company: string, grade: string): string {
  return `${cardId}::GRADED::${company}::${grade}`;
}

export function parseGradedKey(
  key: string,
): { cardId: string; company: string; grade: string } | null {
  const parts = key.split("::");
  if (parts.length !== 4 || parts[1] !== "GRADED") return null;
  return { cardId: parts[0], company: parts[2], grade: parts[3] };
}

/** Owned quantities keyed by `gradedKey(cardId, company, grade)`. */
export type GradedCollectionQuantities = Record<string, number>;

type GradedCardRow = {
  pokemon_card_image_id: string;
  grading_company: string;
  grade: string;
  quantity: number;
};

const GRADED_COLLECTION_PAGE_SIZE = 1000;

/** `collectionId` scopes to one collection; null keeps the historical
 *  owner-scoped read. Same contract as `fetchUserCollection` — see its doc. */
export async function fetchUserGradedCollection(
  userId: string,
  collectionId: string | null = null,
): Promise<GradedCollectionQuantities> {
  const quantities: GradedCollectionQuantities = {};
  for (let from = 0; ; from += GRADED_COLLECTION_PAGE_SIZE) {
    let query = supabase
      .from("user_graded_cards")
      .select("pokemon_card_image_id, grading_company, grade, quantity");
    query = collectionId == null
      ? query.eq("user_id", userId)
      : query.eq("collection_id", collectionId);
    const { data, error } = await query
      .order("id", { ascending: true })
      .range(from, from + GRADED_COLLECTION_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as GradedCardRow[];
    for (const row of rows) {
      if (row.quantity > 0) {
        quantities[gradedKey(row.pokemon_card_image_id, row.grading_company, row.grade)] =
          row.quantity;
      }
    }
    if (rows.length < GRADED_COLLECTION_PAGE_SIZE) break;
  }
  return quantities;
}

export function useGradedCollectionQuantities(
  userId: string | undefined,
  collectionId: string | null = null,
) {
  return useQuery({
    queryKey: userGradedCollectionQueryKey(userId ?? "anonymous", collectionId),
    queryFn: () => fetchUserGradedCollection(userId as string, collectionId),
    enabled: Boolean(userId),
  });
}

export type GradedCollectionAdjustVars = {
  cardId: string;
  company: string;
  grade: string;
  /** Usually 1 | -1 from the stepper, but arbitrary values are supported so
   *  callers can reconcile an un-lotted owned quantity in a single call
   *  (mirrors CollectionAdjustVars.delta). */
  delta: number;
};

type AdjustContext = { previous: GradedCollectionQuantities | undefined };

/**
 * Graded owned-quantity delta for the active collection. `target.binderId`
 * picks the RPC exactly as in useCollectionAdjust: the personal collection
 * uses `graded_collection_adjust_quantity` (get-or-create), a shared binder
 * uses the SECURITY DEFINER `binder_graded_adjust_quantity`, which writes the
 * binder OWNER's user_id the composite FK demands. Both return the
 * authoritative new quantity.
 */
export function useGradedCollectionAdjust(
  userId: string | undefined,
  target: CollectionTarget = PERSONAL_COLLECTION_TARGET,
) {
  const queryClient = useQueryClient();
  const { collectionId, binderId } = target;
  const mutationKey = [
    "graded-collection-adjust",
    userId ?? "anonymous",
    collectionKeyPart(collectionId),
  ];

  return useMutation<number, Error, GradedCollectionAdjustVars, AdjustContext>({
    mutationKey,
    mutationFn: async ({ cardId, company, grade, delta }) => {
      // Same logged-out guard as useCollectionAdjust's mutationFn.
      if (!userId) throw new Error("Sign in to track your collection.");
      const personalCall = () =>
        supabase.rpc("graded_collection_adjust_quantity", {
          p_card_id: cardId,
          p_company: company,
          p_grade: grade,
          p_delta: delta,
        });
      let res = binderId
        ? await supabase.rpc("binder_graded_adjust_quantity", {
            p_collection_id: binderId,
            p_card_id: cardId,
            p_company: company,
            p_grade: grade,
            p_delta: delta,
          })
        : await personalCall();
      // Same ZB042 recovery as useCollectionAdjust: the binder RPC refuses a
      // personal collection outright, and `binderId` can briefly name the
      // personal collection (membership-list load window, or a V1
      // localStorage value). One extra round trip in exactly those cases.
      if (binderId && res.error && (res.error as { code?: string }).code === ERR_PERSONAL_COLLECTION) {
        res = await personalCall();
      }
      if (res.error) throw new Error(res.error.message);
      const qty = typeof res.data === "number" ? res.data : Number(res.data ?? 0);
      return Number.isFinite(qty) ? qty : 0;
    },
    onMutate: async (vars) => {
      if (!userId) return { previous: undefined };
      const key = userGradedCollectionQueryKey(userId, collectionId);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<GradedCollectionQuantities>(key);
      queryClient.setQueryData<GradedCollectionQuantities>(key, (old) => {
        const next = { ...(old ?? {}) };
        const k = gradedKey(vars.cardId, vars.company, vars.grade);
        const qty = Math.max(0, (next[k] ?? 0) + vars.delta);
        if (qty === 0) delete next[k];
        else next[k] = qty;
        return next;
      });
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (!userId) return;
      const key = userGradedCollectionQueryKey(userId, collectionId);
      if (context?.previous !== undefined) {
        queryClient.setQueryData(key, context.previous);
      } else {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
    onSuccess: (newQty, vars) => {
      if (!userId) return;
      // Same out-of-order reconciliation rule as useCollectionAdjust: only the
      // last in-flight adjustment for this holding writes the server truth.
      const inFlight = queryClient.isMutating({
        mutationKey,
        predicate: (m) => {
          const v = m.state.variables as GradedCollectionAdjustVars | undefined;
          return v?.cardId === vars.cardId && v?.company === vars.company &&
            v?.grade === vars.grade;
        },
      });
      if (inFlight > 1) return;
      queryClient.setQueryData<GradedCollectionQuantities>(
        userGradedCollectionQueryKey(userId, collectionId),
        (old) => {
          const next = { ...(old ?? {}) };
          const k = gradedKey(vars.cardId, vars.company, vars.grade);
          if (newQty <= 0) delete next[k];
          else next[k] = newQty;
          return next;
        },
      );
    },
  });
}
