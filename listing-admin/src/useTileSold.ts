import { useEffect, useId, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { compKey, SOLD_COMP_SELECT, type MarketSoldCompRow } from "./catalogTile";
import { chunkedIn } from "./idChunks";
import { tilePrice, type ProductTileRow } from "./ProductTile";
import { isAskingSource, isRealSoldSource, soldCompFlaggedForFinish } from "./soldCompSource";
import { supabase } from "./supabaseClient";
import { collectionStepperFinishes } from "./tcgFinishScope";

/**
 * The eBay line under a tile. Only real sales say "sold"; asking prices say so, and a
 * figure under review or with no sales behind it is left out (the card's page explains it).
 */
export function soldLine(row: ProductTileRow, comp: MarketSoldCompRow | undefined): string | null {
  if (!comp || comp.average_price_cents == null || comp.sample_size === 0) return null;
  const card = {
    tcgplayer_price_cents: row.tcgplayer_price_cents,
    tcgplayer_prices_by_finish: row.tcgplayer_prices_by_finish ?? null,
  };
  const trust = { source: comp.source, sampleSize: comp.sample_size };
  if (soldCompFlaggedForFinish(comp.average_price_cents, comp.card_type, card, trust)) return null;
  const price = tilePrice(comp.average_price_cents);
  if (isAskingSource(comp.source)) return `${price} asking on eBay`;
  return isRealSoldSource(comp.source) ? `Sold for about ${price}` : null;
}

/** Sold lines for the cards on screen, kept live while the page is open. */
export function useTileSold(rows: readonly ProductTileRow[]): (row: ProductTileRow) => string | null {
  const ids = useMemo(() => rows.map((r) => r.id).sort(), [rows]);
  const query = useQuery({
    queryKey: ["catalog-grid-sold-comps", ids.join(",")],
    enabled: ids.length > 0,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const comps = await chunkedIn<MarketSoldCompRow>(ids, async (chunk, from, to) => {
        const { data, error } = await supabase
          .from("market_sold_comps")
          .select(SOLD_COMP_SELECT)
          .in("pokemon_card_image_id", chunk)
          .order("id")
          .range(from, to);
        if (error) throw error;
        return (data ?? []) as MarketSoldCompRow[];
      });
      return Object.fromEntries(
        comps.flatMap((c) =>
          c.pokemon_card_image_id ? [[compKey(c.pokemon_card_image_id, c.card_type), c]] : [],
        ),
      ) as Record<string, MarketSoldCompRow>;
    },
  });

  const live = useRef({ ids: new Set<string>(), refetch: query.refetch });
  useEffect(() => {
    live.current = { ids: new Set(ids), refetch: query.refetch };
  });
  const instance = useId();
  useEffect(() => {
    // The worker writes in bursts, so several changes become one read.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel(`tile-sold:${instance}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "market_sold_comps" }, (payload) => {
        const id = (payload.new as Partial<MarketSoldCompRow> | null)?.pokemon_card_image_id;
        if (id && !live.current.ids.has(id)) return;
        timer ??= setTimeout(() => {
          timer = null;
          void live.current.refetch();
        }, 1000);
      })
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [instance]);

  return (row) => {
    const finish = collectionStepperFinishes({
      tcgplayer_prices_by_finish: row.tcgplayer_prices_by_finish ?? null,
      tcgplayer_price_cents: row.tcgplayer_price_cents,
    })[0];
    return finish ? soldLine(row, query.data?.[compKey(row.id, finish)]) : null;
  };
}
