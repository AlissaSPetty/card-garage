import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * Card Detail watchlist star toggle. Mirrors useAlerts.ts's shape: one cache
 * entry per user (a Set of watched card ids), optimistic toggle via RPC-free
 * direct table writes (RLS scopes everything to the caller's own rows).
 */

export const USER_WATCHLIST_QUERY_PREFIX = "user-watchlist";

export function userWatchlistQueryKey(userId: string) {
  return [USER_WATCHLIST_QUERY_PREFIX, userId] as const;
}

export type WatchedCardIds = ReadonlySet<string>;

export async function fetchWatchlist(userId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("watchlist")
    .select("pokemon_card_image_id")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((r) => r.pokemon_card_image_id as string));
}

export function useWatchlist(userId: string | undefined) {
  return useQuery({
    queryKey: userWatchlistQueryKey(userId ?? "anonymous"),
    queryFn: () => fetchWatchlist(userId as string),
    enabled: Boolean(userId),
  });
}

type ToggleContext = { previous: Set<string> | undefined };

export function useToggleWatchlist(userId: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation<void, Error, { cardId: string; watched: boolean }, ToggleContext>({
    mutationFn: async ({ cardId, watched }) => {
      if (!userId) throw new Error("Sign in to use the watchlist.");
      if (watched) {
        const { error } = await supabase
          .from("watchlist")
          .delete()
          .eq("user_id", userId)
          .eq("pokemon_card_image_id", cardId);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase
          .from("watchlist")
          .insert({ user_id: userId, pokemon_card_image_id: cardId });
        if (error) throw new Error(error.message);
      }
    },
    onMutate: async ({ cardId, watched }) => {
      if (!userId) return { previous: undefined };
      const key = userWatchlistQueryKey(userId);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Set<string>>(key);
      queryClient.setQueryData<Set<string>>(key, (old) => {
        const next = new Set(old ?? []);
        if (watched) next.delete(cardId);
        else next.add(cardId);
        return next;
      });
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (!userId) return;
      const key = userWatchlistQueryKey(userId);
      if (context?.previous !== undefined) {
        queryClient.setQueryData(key, context.previous);
      } else {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}
