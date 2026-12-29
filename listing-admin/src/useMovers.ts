import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

export type Mover = {
  id: string;
  name: string;
  image_url: string | null;
  card_set: string | null;
  card_number: string | null;
  rarity: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
  set_release_date: string | null;
  /** Change between the last two TCGplayer updates. Negative is down. */
  deltaCents: number | null;
};

const SOURCE = {
  cards: { table: "dashboard_hot_movers", max: 24 },
  boxes: { table: "dashboard_hot_sealed_movers", max: 12 },
} as const;

async function fetchMovers(kind: keyof typeof SOURCE): Promise<Mover[]> {
  const { table, max } = SOURCE[kind];
  const { data, error } = await supabase
    .from(table)
    .select(
      "pokemon_card_image_id, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign",
    )
    .order("rank", { ascending: true })
    .limit(max);
  if (error) throw error;
  const ranked = (data ?? []) as {
    pokemon_card_image_id: string;
    tcgplayer_card_max_abs_price_delta_cents: number | null;
    tcgplayer_card_price_delta_sign: number | null;
  }[];
  if (ranked.length === 0) return [];
  const { data: cards, error: cardsError } = await supabase
    .from("pokemon_card_images")
    .select(
      "id, name, image_url, card_set, card_number, rarity, tcgplayer_price_cents, tcgplayer_prices_by_finish, set_release_date",
    )
    .in("id", ranked.map((r) => r.pokemon_card_image_id));
  if (cardsError) throw cardsError;
  const byId = new Map((cards ?? []).map((c) => [(c as { id: string }).id, c]));
  return ranked.flatMap((r) => {
    const card = byId.get(r.pokemon_card_image_id);
    if (!card) return [];
    const size = r.tcgplayer_card_max_abs_price_delta_cents;
    const sign = r.tcgplayer_card_price_delta_sign;
    const deltaCents = size == null || sign == null ? null : size * sign;
    return [{ ...(card as Omit<Mover, "deltaCents">), deltaCents }];
  });
}

/** The biggest price changes since the last TCGplayer update, biggest first: 24 cards, or up to 12 boxes. */
export function useMovers(kind: keyof typeof SOURCE = "cards") {
  return useQuery({
    queryKey: ["movers", kind],
    queryFn: () => fetchMovers(kind),
    staleTime: 1000 * 60 * 5,
  });
}
