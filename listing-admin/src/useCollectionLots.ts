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

function lotsKey(userId: string, cardId: string) {
  return ["collection-lots", userId, cardId] as const;
}

export function useCollectionLots(userId: string, cardId: string) {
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
 */
export async function addCollectionLot(
  userId: string,
  cardId: string,
  lot: NewCollectionLot,
): Promise<void> {
  const { grading_company, grade, ...base } = lot;
  const { error } = await supabase.from("user_collection_card_lots").insert({
    user_id: userId,
    pokemon_card_image_id: cardId,
    ...base,
    grading_company: grading_company ?? null,
    grade: grade ?? null,
  });
  if (error) throw error;
  if (grading_company != null && grade != null) {
    await supabase.rpc("graded_collection_adjust_quantity", {
      p_card_id: cardId,
      p_company: grading_company,
      p_grade: grade,
      p_delta: lot.quantity,
    });
  } else {
    await supabase.rpc("collection_adjust_quantity", {
      p_card_id: cardId,
      p_card_type: lot.card_type,
      p_delta: lot.quantity,
    });
  }
}

export function useAddCollectionLot(userId: string, cardId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (lot: NewCollectionLot) => addCollectionLot(userId, cardId, lot),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId) });
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId) });
      void qc.invalidateQueries({ queryKey: userGradedCollectionQueryKey(userId) });
    },
  });
}

export function useDeleteCollectionLot(userId: string, cardId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lot: {
      id: string;
      quantity: number;
      card_type: string;
      grading_company?: string | null;
      grade?: string | null;
    }) => {
      const { error } = await supabase
        .from("user_collection_card_lots")
        .delete()
        .eq("id", lot.id)
        .eq("user_id", userId);
      if (error) throw error;
      if (lot.grading_company != null && lot.grade != null) {
        await supabase.rpc("graded_collection_adjust_quantity", {
          p_card_id: cardId,
          p_company: lot.grading_company,
          p_grade: lot.grade,
          p_delta: -lot.quantity,
        });
      } else {
        await supabase.rpc("collection_adjust_quantity", {
          p_card_id: cardId,
          p_card_type: lot.card_type,
          p_delta: -lot.quantity,
        });
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId) });
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId) });
      void qc.invalidateQueries({ queryKey: userGradedCollectionQueryKey(userId) });
    },
  });
}
