import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { chunkedIn } from "../idChunks";
import { supabase } from "../supabaseClient";
import { useLoadError } from "./LoadError";

type MatchRow = { pokemon_card_image_id: string; matched_name: string | null; console_name: string | null };

/**
 * The PriceCharting product each card is matched to, as display text. Returns
 * undefined for a card the last read didn't cover: while the ids change the
 * previous read is kept, and "unknown" would be untrue for a new row.
 */
export function usePricechartingMatches(cardIds: string[]) {
  const ids = [...new Set(cardIds)].sort();
  const query = useQuery({
    queryKey: ["admin-pricecharting-matches", ids],
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
    // As often as the rows, so an old match doesn't stay beside a new price.
    refetchInterval: 120_000,
    queryFn: async () => {
      const rows = await chunkedIn<MatchRow>(ids, async (chunk, from, to) => {
        const { data, error } = await supabase
          .from("pokemon_card_pricecharting_id")
          .select("pokemon_card_image_id, matched_name, console_name")
          .in("pokemon_card_image_id", chunk)
          .order("pokemon_card_image_id")
          .range(from, to);
        if (error) throw error;
        return (data ?? []) as MatchRow[];
      });
      return { ids, byId: Object.fromEntries(rows.map((r) => [r.pokemon_card_image_id, r])) };
    },
  });

  const error = useLoadError(query);

  const matchText = (cardId: string): string | undefined => {
    if (!query.data?.ids.includes(cardId)) return undefined;
    const match = query.data.byId[cardId];
    if (!match?.matched_name) return "Matched product unknown";
    return `Matched to: ${match.matched_name}${match.console_name ? ` (${match.console_name})` : ""}`;
  };
  return { error: ids.length > 0 ? error : null, matchText };
}
