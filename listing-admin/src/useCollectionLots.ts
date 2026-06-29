import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { userCollectionQueryKey } from "./useCollection";

export type CollectionLot = {
  id: string;
  card_type: string;
  quantity: number;
  price_cents: number;
  acquired_at: string;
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
        .select("id, card_type, quantity, price_cents, acquired_at")
        .eq("pokemon_card_image_id", cardId)
        .order("acquired_at", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as CollectionLot[];
    },
    enabled: Boolean(userId && cardId),
  });
}

export function useAddCollectionLot(userId: string, cardId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lot: {
      card_type: string;
      quantity: number;
      price_cents: number;
      acquired_at: string;
    }) => {
      const { error } = await supabase.from("user_collection_card_lots").insert({
        user_id: userId,
        pokemon_card_image_id: cardId,
        ...lot,
      });
      if (error) throw error;
      await supabase.rpc("collection_adjust_quantity", {
        p_card_id: cardId,
        p_card_type: lot.card_type,
        p_delta: lot.quantity,
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId) });
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId) });
    },
  });
}

export function useDeleteCollectionLot(userId: string, cardId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lot: { id: string; quantity: number; card_type: string }) => {
      const { error } = await supabase
        .from("user_collection_card_lots")
        .delete()
        .eq("id", lot.id)
        .eq("user_id", userId);
      if (error) throw error;
      await supabase.rpc("collection_adjust_quantity", {
        p_card_id: cardId,
        p_card_type: lot.card_type,
        p_delta: -lot.quantity,
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId) });
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId) });
    },
  });
}
