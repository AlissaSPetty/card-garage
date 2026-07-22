import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * Card Detail "N collectors own this card" stat — backed by the
 * card_owner_count(p_card_id) RPC (migration 20260901000000), which
 * aggregates across user_collection_cards + user_graded_cards server-side
 * (both are owner-only RLS, so a plain client read can't count other users'
 * rows). Anon-readable, like the rest of the page's product data.
 */

export function cardOwnerCountQueryKey(cardId: string) {
  return ["card-owner-count", cardId] as const;
}

export async function fetchCardOwnerCount(cardId: string): Promise<number> {
  const { data, error } = await supabase.rpc("card_owner_count", { p_card_id: cardId });
  if (error) throw new Error(error.message);
  return typeof data === "number" ? data : 0;
}

export function useCardOwnerCount(cardId: string | undefined) {
  return useQuery({
    queryKey: cardOwnerCountQueryKey(cardId ?? ""),
    queryFn: () => fetchCardOwnerCount(cardId as string),
    enabled: Boolean(cardId),
    staleTime: 5 * 60 * 1000,
  });
}
