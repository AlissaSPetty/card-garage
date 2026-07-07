import { useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { collectionKey, useCollectionQuantities } from "./useCollection";
import { primaryPriceCentsForFinish, type TcgFinish } from "./tcgFinishScope";

/**
 * POST-08 portfolio valuation — blends TCGplayer market price with the eBay
 * sold average, same finish as the collection row, falling back to TCG-only
 * when no sold comp exists yet (business rule: never mix finishes).
 */

type OwnedCardRow = {
  id: string;
  name: string;
  image_url: string | null;
  card_number: string | null;
  card_set: string | null;
  series: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
};

type SoldCompRow = {
  pokemon_card_image_id: string | null;
  card_type: string;
  average_price_cents: number | null;
};

export type PortfolioLine = {
  cardId: string;
  cardType: string;
  quantity: number;
  name: string;
  imageUrl: string | null;
  cardNumber: string | null;
  cardSet: string | null;
  series: string | null;
  isSealed: boolean;
  tcgUnitCents: number | null;
  soldUnitCents: number | null;
  unitValueCents: number | null;
  lineTotalCents: number;
  soldMissing: boolean;
};

/** max(tcg, sold) with fallback to whichever is present; null when both missing. */
export function combineUnitValueCents(
  tcgCents: number | null,
  soldCents: number | null,
): number | null {
  if (tcgCents == null) return soldCents;
  if (soldCents == null) return tcgCents;
  return Math.max(tcgCents, soldCents);
}

const OWNED_CARDS_SELECT =
  "id, name, image_url, card_number, card_set, series, tcgplayer_price_cents, tcgplayer_prices_by_finish";

export function usePortfolioValuation(userId: string | undefined) {
  const queryClient = useQueryClient();
  const quantities = useCollectionQuantities(userId);

  const ownedCardIds = useMemo(() => {
    const qty = quantities.data;
    if (!qty) return [];
    const seen = new Set<string>();
    for (const key of Object.keys(qty)) seen.add(key.split("::")[0]!);
    return Array.from(seen);
  }, [quantities.data]);

  const cardsQueryKey = ["portfolio-valuation-cards", userId ?? "anonymous", ownedCardIds.join(",")] as const;
  const cardsQuery = useQuery({
    queryKey: cardsQueryKey,
    enabled: Boolean(userId) && ownedCardIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select(OWNED_CARDS_SELECT)
        .in("id", ownedCardIds);
      if (error) throw new Error(error.message);
      return (data ?? []) as OwnedCardRow[];
    },
  });

  const soldQueryKey = ["portfolio-valuation-sold", userId ?? "anonymous", ownedCardIds.join(",")] as const;
  const soldQuery = useQuery({
    queryKey: soldQueryKey,
    enabled: Boolean(userId) && ownedCardIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("market_sold_comps")
        .select("pokemon_card_image_id, card_type, average_price_cents")
        .in("pokemon_card_image_id", ownedCardIds);
      if (error) throw new Error(error.message);
      return (data ?? []) as SoldCompRow[];
    },
  });

  // Realtime: a sold-comp change for an owned card should update the
  // portfolio total within ~1s without a full page refetch (POST-08 AC #3).
  const ownedIdsRef = useRef<string[]>([]);
  ownedIdsRef.current = ownedCardIds;
  useEffect(() => {
    if (!userId) return;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const schedule = (pid: string | undefined) => {
      if (!pid || !ownedIdsRef.current.includes(pid)) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        debounce = null;
        void queryClient.invalidateQueries({ queryKey: ["portfolio-valuation-sold", userId] });
      }, 800);
    };
    const ch = supabase
      .channel("portfolio_valuation_sold_comps")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "market_sold_comps" },
        (payload) => {
          const row = (payload.new ?? payload.old) as { pokemon_card_image_id?: string } | null;
          schedule(row?.pokemon_card_image_id);
        },
      )
      .subscribe();
    return () => {
      if (debounce) clearTimeout(debounce);
      void supabase.removeChannel(ch);
    };
  }, [userId, queryClient]);

  const lines = useMemo<PortfolioLine[]>(() => {
    const qty = quantities.data ?? {};
    const cardById = new Map((cardsQuery.data ?? []).map((c) => [c.id, c]));
    const soldByKey = new Map(
      (soldQuery.data ?? []).map((r) => [collectionKey(r.pokemon_card_image_id ?? "", r.card_type), r]),
    );

    const out: PortfolioLine[] = [];
    for (const [key, quantity] of Object.entries(qty)) {
      if (quantity <= 0) continue;
      const [cardId, cardType] = key.split("::") as [string, string];
      const card = cardById.get(cardId);
      if (!card) continue;
      const isSealed = !card.card_number || card.card_number.trim() === "";
      const tcgUnitCents = isSealed
        ? card.tcgplayer_price_cents
        : primaryPriceCentsForFinish(card, cardType as TcgFinish);
      const soldRow = soldByKey.get(key);
      const soldUnitCents = soldRow?.average_price_cents ?? null;
      const unitValueCents = combineUnitValueCents(tcgUnitCents, soldUnitCents);
      out.push({
        cardId,
        cardType,
        quantity,
        name: card.name,
        imageUrl: card.image_url,
        cardNumber: card.card_number,
        cardSet: card.card_set,
        series: card.series,
        isSealed,
        tcgUnitCents,
        soldUnitCents,
        unitValueCents,
        lineTotalCents: (unitValueCents ?? 0) * quantity,
        soldMissing: soldUnitCents == null,
      });
    }
    out.sort((a, b) => b.lineTotalCents - a.lineTotalCents);
    return out;
  }, [quantities.data, cardsQuery.data, soldQuery.data]);

  const totals = useMemo(() => {
    let totalValueCents = 0;
    let singlesValueCents = 0;
    let sealedValueCents = 0;
    for (const line of lines) {
      totalValueCents += line.lineTotalCents;
      if (line.isSealed) sealedValueCents += line.lineTotalCents;
      else singlesValueCents += line.lineTotalCents;
    }
    return { totalValueCents, singlesValueCents, sealedValueCents };
  }, [lines]);

  return {
    lines,
    totals,
    isLoading: quantities.isLoading || cardsQuery.isLoading || soldQuery.isLoading,
  };
}
