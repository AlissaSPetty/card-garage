import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { userCollectionQueryKey } from "./useCollection";
import { userGradedCollectionQueryKey } from "./useGradedCollection";

export type CollectionLot = {
  id: string;
  card_type: string;
  quantity: number;
  price_cents: number;
  acquired_at: string;
  /** Set (with grade) on graded-purchase lots — graded-cards Phase 4. */
  grading_company: string | null;
  grade: string | null;
};

function lotsKey(userId: string | undefined, cardId: string) {
  return ["collection-lots", userId ?? "anonymous", cardId] as const;
}

export function useCollectionLots(userId: string | undefined, cardId: string) {
  return useQuery({
    queryKey: lotsKey(userId, cardId),
    queryFn: async (): Promise<CollectionLot[]> => {
      const { data, error } = await supabase
        .from("user_collection_card_lots")
        .select("id, card_type, quantity, price_cents, acquired_at, grading_company, grade")
        .eq("pokemon_card_image_id", cardId)
        .order("acquired_at", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as CollectionLot[];
    },
    enabled: Boolean(userId && cardId),
  });
}

export type NewCollectionLot = {
  card_type: string;
  quantity: number;
  price_cents: number;
  acquired_at: string;
  /** Both set → a graded-purchase lot; the owned count adjusts the graded holding. */
  grading_company?: string;
  grade?: string;
};

/**
 * Non-hook write path shared by useAddCollectionLot (single-card, hook-scoped)
 * and any caller that needs to write lots for many different card ids in one
 * pass (the dashboard's price-paid popover, the CSV importer) without
 * mounting a `useCollectionLots(userId, cardId)` hook per row.
 *
 * Delegates to the collection_add_lot() RPC (migration 20260801000000) so the
 * lot insert and the raw/graded quantity bump happen in ONE transaction —
 * previously these were two separate calls with the second's result never
 * checked, so a failed quantity-adjust silently left an orphaned lot. The RPC
 * derives the owner from auth.uid() server-side, so the `_userId` param is no
 * longer read here — kept in the signature so every call site (CSV import,
 * price-paid popover, SetCompletionPage) needs no change.
 */
export async function addCollectionLot(
  _userId: string,
  cardId: string,
  lot: NewCollectionLot,
): Promise<void> {
  // Same logged-out guard as useCollectionAdjust's mutationFn.
  if (!_userId) throw new Error("Sign in to track your collection.");
  const { error } = await supabase.rpc("collection_add_lot", {
    p_card_id: cardId,
    p_card_type: lot.card_type,
    p_quantity: lot.quantity,
    p_price_cents: lot.price_cents,
    p_acquired_at: lot.acquired_at,
    p_grading_company: lot.grading_company ?? null,
    p_grade: lot.grade ?? null,
  });
  if (error) throw error;
}

export function useAddCollectionLot(userId: string | undefined, cardId: string) {
  const qc = useQueryClient();
  return useMutation({
    // addCollectionLot throws "Sign in…" on a falsy userId (logged-out guard).
    mutationFn: (lot: NewCollectionLot) => addCollectionLot(userId ?? "", cardId, lot),
    onSuccess: () => {
      if (!userId) return;
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId) });
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId) });
      void qc.invalidateQueries({ queryKey: userGradedCollectionQueryKey(userId) });
    },
  });
}

/**
 * Delegates to the collection_delete_lot() RPC (migration 20260801000000),
 * which reads the lot's card_type/quantity/grading_company/grade itself and
 * deletes the lot + decrements the matching raw/graded holding in ONE
 * transaction — the caller no longer needs to (and cannot accidentally)
 * pass stale lot fields for the decrement.
 */
export function useDeleteCollectionLot(userId: string | undefined, cardId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lot: { id: string }) => {
      const { error } = await supabase.rpc("collection_delete_lot", { p_lot_id: lot.id });
      if (error) throw error;
    },
    onSuccess: () => {
      if (!userId) return;
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId) });
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId) });
      void qc.invalidateQueries({ queryKey: userGradedCollectionQueryKey(userId) });
    },
  });
}
