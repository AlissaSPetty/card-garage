import { useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { SOLD_COMP_SELECT } from "./catalogTile";

/**
 * Hover-prefetch the card detail page (identity + sold comps), debounced and
 * concurrency-capped so a fast scan across tiles doesn't storm the network.
 * Shared by the dashboard's Hot-24 carousel and the reusable <CatalogGrid>.
 */
export function useCardDetailPrefetch(): {
  prefetchCardDetail: (cardId: string) => void;
  cancelPrefetchCardDetail: (cardId: string) => void;
} {
  const queryClient = useQueryClient();
  const prefetchTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const prefetchInFlightRef = useRef(0);
  const MAX_PREFETCH_CONCURRENT = 3;
  const PREFETCH_DEBOUNCE_MS = 200;

  const prefetchCardDetail = useCallback(
    (cardId: string) => {
      const existing = prefetchTimersRef.current.get(cardId);
      if (existing != null) clearTimeout(existing);
      const timer = setTimeout(() => {
        prefetchTimersRef.current.delete(cardId);
        if (prefetchInFlightRef.current >= MAX_PREFETCH_CONCURRENT) return;
        prefetchInFlightRef.current++;
        void Promise.all([
          queryClient.prefetchQuery({
            queryKey: ["card-detail-identity", cardId],
            staleTime: 60_000,
            retry: false,
            queryFn: async () => {
              const { data, error } = await supabase
                .from("pokemon_card_images_with_market_activity")
                .select(
                  "id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, holo_image_url, reverse_holo_image_url, series, card_set, details, rarity, artist, card_number, created_at, updated_at",
                )
                .eq("id", cardId)
                .maybeSingle();
              // Throw on error — a swallowed failure would cache null as a
              // SUCCESS for 60s (and into the IDB-persisted cache), and
              // CardDetailPage's hadCached check treats a cached null as a
              // real "no such card" with no error path.
              if (error) throw error;
              return data ?? null;
            },
          }),
          queryClient.prefetchQuery({
            queryKey: ["card-detail-sold-comps", cardId],
            staleTime: 60_000,
            retry: false,
            queryFn: async () => {
              const { data, error } = await supabase
                .from("market_sold_comps")
                .select(SOLD_COMP_SELECT)
                .eq("pokemon_card_image_id", cardId);
              // Same contract as the identity query: a failure must stay a
              // failure, never a cached empty list.
              if (error) throw error;
              return data ?? [];
            },
          }),
        ]).finally(() => {
          prefetchInFlightRef.current = Math.max(0, prefetchInFlightRef.current - 1);
        });
      }, PREFETCH_DEBOUNCE_MS);
      prefetchTimersRef.current.set(cardId, timer);
    },
    [queryClient],
  );

  const cancelPrefetchCardDetail = useCallback((cardId: string) => {
    const existing = prefetchTimersRef.current.get(cardId);
    if (existing != null) {
      clearTimeout(existing);
      prefetchTimersRef.current.delete(cardId);
    }
  }, []);

  return { prefetchCardDetail, cancelPrefetchCardDetail };
}
