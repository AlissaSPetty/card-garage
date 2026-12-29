import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import type { PortfolioLine } from "../usePortfolioValuation";
import { setChecklistKey } from "./collectionMetrics";
import { setChecklistRows } from "../catalogKind";

/**
 * The extra reads behind `/collection`: eBay listings, sale counts, set
 * checklists and wishlist cards. Only the most valuable holdings are looked up,
 * never a whole collection, and every id list is split so it fits in a URL.
 */

/** Holdings deep enough down the ranking never appear in a ranked module. */
export const CANDIDATE_LIMIT = 60;

/** Sets shown in the completion module (and therefore catalogued). */
export const COMPLETION_SET_LIMIT = 12;

/** Ids per PostgREST request — keeps the `in.()` filter inside header limits. */
const ID_CHUNK = 120;

/** PostgREST caps a response at 1000 rows; page until a short page. */
const PAGE_SIZE = 1000;

async function chunked<T>(
  ids: readonly string[],
  fetchChunk: (chunk: string[]) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    out.push(...(await fetchChunk(ids.slice(i, i + ID_CHUNK))));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Live eBay listing per card
// ---------------------------------------------------------------------------

export type BinQuote = {
  cardId: string;
  cardType: string;
  priceCents: number;
  listingUrl: string;
  updatedAt: string | null;
};

type BinRow = {
  pokemon_card_image_id: string;
  card_type: string;
  price_cents_history: unknown;
  listing_url: string | null;
  updated_at: string | null;
};

/** A listing nobody has seen for two weekly crawls has probably ended. */
const BIN_FRESH_DAYS = 14;

/** The linked listing's own price. The row's average covers several listings. */
function linkedListingCents(history: unknown): number | null {
  const last = Array.isArray(history) ? Number(history[history.length - 1]) : NaN;
  return Number.isFinite(last) && last > 0 ? last : null;
}

/**
 * The live eBay listing we link to, per (card, finish): one seller's asking
 * price, not the lowest and not a sale. Free for everyone. Reads stored rows
 * only; nothing here triggers a refresh. Listings that failed the "is it this
 * card" check are left out.
 */
export function useEbayListingByHolding(cardIds: readonly string[]) {
  return useQuery({
    // "v2": the price was an average before (query is persisted).
    queryKey: ["collection-bin", "v2", cardIds.join(",")],
    enabled: cardIds.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Map<string, BinQuote>> => {
      const since = new Date(Date.now() - BIN_FRESH_DAYS * 86_400_000).toISOString();
      const rows = await chunked(cardIds, async (chunk) => {
        const { data, error } = await supabase
          .from("market_rss_cards")
          .select("pokemon_card_image_id, card_type, price_cents_history, listing_url, updated_at")
          .in("pokemon_card_image_id", chunk)
          .is("listing_mismatch_reason", null)
          .gte("updated_at", since);
        if (error) throw new Error(error.message);
        return (data ?? []) as BinRow[];
      });

      const byKey = new Map<string, BinQuote>();
      for (const row of rows) {
        const priceCents = linkedListingCents(row.price_cents_history);
        if (priceCents == null || !row.listing_url) continue;
        const k = `${row.pokemon_card_image_id}::${row.card_type}`;
        const existing = byKey.get(k);
        if (existing != null && existing.priceCents <= priceCents) continue;
        byKey.set(k, {
          cardId: row.pokemon_card_image_id,
          cardType: row.card_type,
          priceCents,
          listingUrl: row.listing_url,
          updatedAt: row.updated_at,
        });
      }
      return byKey;
    },
  });
}

// ---------------------------------------------------------------------------
// Sales velocity (liquidity)
// ---------------------------------------------------------------------------

/** Observed sales in 30 days at or above which a card reads as liquid. */
export const LIQUID_SALES_30D = 5;

/**
 * 30-day observed sale counts per card.
 *
 * `market_observed_sales` is never pruned, so the read is bounded by an
 * explicit 30-day window — without it a hot mover's entire accumulated history
 * comes back on every page load. Same window as the card detail page's
 * "● Liquid" badge, so the two surfaces agree.
 */
export function useSalesVelocity(cardIds: readonly string[]) {
  const key = ["collection-velocity", cardIds.join(",")] as const;
  return useQuery({
    queryKey: key,
    enabled: cardIds.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<Map<string, number>> => {
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const rows = await chunked(cardIds, async (chunk) => {
        const out: { pokemon_card_image_id: string; quantity: number }[] = [];
        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await supabase
            .from("market_observed_sales")
            .select("pokemon_card_image_id, quantity")
            .in("pokemon_card_image_id", chunk)
            .gte("observed_at", since)
            // Flagged sales (listing title failed the identity check,
            // 20261110000000) are not sales of this card.
            .is("listing_mismatch_reason", null)
            // `.range()` paging is only sound over a stable total order, and
            // Postgres gives no ordering guarantee without one — an unordered
            // second page can repeat or drop rows, which here silently inflates
            // or deflates a card's 30-day sale count. `id` is the table's
            // primary key, so it is unique and total.
            .order("id", { ascending: true })
            .range(from, from + PAGE_SIZE - 1);
          if (error) throw new Error(error.message);
          const page = (data ?? []) as { pokemon_card_image_id: string; quantity: number }[];
          out.push(...page);
          if (page.length < PAGE_SIZE) break;
        }
        return out;
      });

      const counts = new Map<string, number>();
      for (const row of rows) {
        counts.set(
          row.pokemon_card_image_id,
          (counts.get(row.pokemon_card_image_id) ?? 0) + (row.quantity ?? 0),
        );
      }
      return counts;
    },
  });
}

// ---------------------------------------------------------------------------
// Set completion catalogue
// ---------------------------------------------------------------------------

export type SetCatalogEntry = { id: string; cardNumber: string | null };

/**
 * The checklist for the sets the user collects, which is all the completion
 * module needs: the owned side comes from holdings already in memory, and the
 * base/art keying is a function of the printed fraction alone.
 *
 * Only narrow columns are selected and only for the user's top sets —
 * pulling whole card rows for a dozen 250-card sets to render six progress
 * bars would be the single heaviest request on the page.
 *
 * Base table, so no `is_single` column: every row of the set is paged in
 * (sealed/code rows included — a handful per set) and narrowed client-side by
 * setChecklistRows — singles only, numbered-only unless the set has no
 * numbered card. `rarity` + `name` are selected because isSingleCard needs
 * them to recognise an unnumbered single.
 */
export function useSetCatalog(setNames: readonly string[]) {
  // "v2": entries gained `id` and the unnumbered-set rule (query is persisted).
  const key = ["collection-set-catalog", "v2", setNames.join("|")] as const;
  return useQuery({
    queryKey: key,
    enabled: setNames.length > 0,
    staleTime: 60 * 60_000,
    queryFn: async (): Promise<Map<string, SetCatalogEntry[]>> => {
      const bySet = new Map<string, SetCatalogEntry[]>();
      for (const setName of setNames) {
        const rows: SetCatalogRow[] = [];
        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await supabase
            .from("pokemon_card_images")
            .select("id, card_number, rarity, name")
            .eq("card_set", setName)
            // `card_number` alone is not unique within a set (reprints, the
            // same number across finishes, and null for unnumbered rows), and
            // a non-total order makes the second page's contents undefined —
            // which here would shift the set-completion DENOMINATOR. `id`
            // breaks every tie.
            .order("card_number", { ascending: true })
            .order("id", { ascending: true })
            .range(from, from + PAGE_SIZE - 1);
          if (error) throw new Error(error.message);
          const page = (data ?? []) as SetCatalogRow[];
          rows.push(...page);
          if (page.length < PAGE_SIZE) break;
        }
        bySet.set(
          setName,
          setChecklistRows(rows).map((r) => ({ id: r.id, cardNumber: r.card_number })),
        );
      }
      return bySet;
    },
  });
}

type SetCatalogRow = {
  id: string;
  card_number: string | null;
  rarity: string | null;
  name: string | null;
};

// ---------------------------------------------------------------------------
// Watchlist cards (followed but not owned)
// ---------------------------------------------------------------------------

export type WatchedCard = {
  id: string;
  name: string;
  imageUrl: string | null;
  cardNumber: string | null;
  cardSet: string | null;
  priceCents: number | null;
  rarity: string | null;
  setReleaseDate: string | null;
  pricesByFinish: Record<string, unknown> | null;
};

/** Display details for cards on the wishlist or with an alert. */
export function useWatchedCardDetails(cardIds: readonly string[]) {
  const key = ["collection-watched-cards", "v2", cardIds.join(",")] as const;
  return useQuery({
    queryKey: key,
    enabled: cardIds.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Map<string, WatchedCard>> => {
      const rows = await chunked(cardIds, async (chunk) => {
        const { data, error } = await supabase
          .from("pokemon_card_images")
          .select("id, name, image_url, card_number, card_set, rarity, tcgplayer_price_cents, tcgplayer_prices_by_finish, set_release_date")
          .in("id", chunk);
        if (error) throw new Error(error.message);
        return (data ?? []) as {
          id: string;
          name: string;
          image_url: string | null;
          card_number: string | null;
          card_set: string | null;
          rarity: string | null;
          tcgplayer_price_cents: number | null;
          tcgplayer_prices_by_finish: Record<string, unknown> | null;
          set_release_date: string | null;
        }[];
      });
      return new Map(
        rows.map((r) => [
          r.id,
          {
            id: r.id,
            name: r.name,
            imageUrl: r.image_url,
            cardNumber: r.card_number,
            cardSet: r.card_set,
            priceCents: r.tcgplayer_price_cents,
            rarity: r.rarity,
            setReleaseDate: r.set_release_date,
            pricesByFinish: r.tcgplayer_prices_by_finish,
          },
        ]),
      );
    },
  });
}

// ---------------------------------------------------------------------------
// Composed hook
// ---------------------------------------------------------------------------

export type CollectionInsights = {
  /** The live eBay listing we link to, keyed by `cardId::cardType`. */
  binByHolding: Map<string, BinQuote>;
  /** 30-day observed sales, keyed by card id. */
  salesByCard: Map<string, number>;
  /** Card numbers per set, for completion denominators. */
  catalogBySet: Map<string, SetCatalogEntry[]>;
  /** Watchlist card details, keyed by card id. */
  watchedById: Map<string, WatchedCard>;
  isLoading: boolean;
};

const EMPTY_MAP = new Map<string, never>();

/**
 * Coerce a cached query result back into a Map.
 *
 * These queries return Maps, and query results round-trip through IndexedDB.
 * `queryClient.ts` now serializes Maps faithfully, but a cache entry written by
 * an older build is a plain object (`JSON.stringify(new Map())` is `{}`) and
 * hydrates as one — which is what produced "binByHolding.get is not a
 * function". The hook's own type says Map, so nothing downstream guards; this
 * is the one place that can, and it recovers the entries rather than blanking
 * the module.
 */
export function asMap<V>(data: unknown): Map<string, V> {
  if (data instanceof Map) return data as Map<string, V>;
  if (Array.isArray(data)) return new Map(data as [string, V][]);
  if (data != null && typeof data === "object") {
    return new Map(Object.entries(data as Record<string, V>));
  }
  return EMPTY_MAP as Map<string, V>;
}

export type CollectionInsightsOptions = {
  /** Card ids on the watchlist (owned or not). */
  watchedCardIds: readonly string[];
};

/**
 * One call for every enrichment the analysis modules need. Each underlying
 * query is separately keyed and separately cached, so a slow module never
 * blocks the hero — the page paints value first and fills analysis in behind it.
 */
export function useCollectionInsights(
  lines: readonly PortfolioLine[],
  options: CollectionInsightsOptions,
): CollectionInsights {
  const { watchedCardIds } = options;

  // Ranked candidates: the top holdings by value, one entry per card.
  const candidateCardIds = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const line of lines) {
      if (seen.has(line.cardId)) continue;
      seen.add(line.cardId);
      out.push(line.cardId);
      if (out.length >= CANDIDATE_LIMIT) break;
    }
    return out;
  }, [lines]);

  const completionSetNames = useMemo(() => {
    const valueBySet = new Map<string, number>();
    for (const line of lines) {
      // Sealed product has no set-completion concept — excluded, not
      // substituted, because a "sealed set" would be a fiction.
      if (line.isSealed || line.cardSet == null) continue;
      valueBySet.set(line.cardSet, (valueBySet.get(line.cardSet) ?? 0) + line.lineTotalCents);
    }
    return Array.from(valueBySet.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, COMPLETION_SET_LIMIT)
      .map(([name]) => name);
  }, [lines]);

  const bin = useEbayListingByHolding(candidateCardIds);
  const velocity = useSalesVelocity(candidateCardIds);
  const catalog = useSetCatalog(completionSetNames);
  const watched = useWatchedCardDetails(watchedCardIds);

  return {
    binByHolding: asMap<BinQuote>(bin.data),
    salesByCard: asMap<number>(velocity.data),
    catalogBySet: asMap<SetCatalogEntry[]>(catalog.data),
    watchedById: asMap<WatchedCard>(watched.data),
    isLoading: bin.isLoading || velocity.isLoading || catalog.isLoading,
  };
}

/**
 * Owned checklist keys per set, the numerator side of set completion. Built
 * from holdings already in memory, so it costs nothing and stays in sync with
 * the quantity steppers.
 *
 * Keyed by `setChecklistKey`: the printed number for a numbered card, the card
 * id for an unnumbered one — so a set made entirely of unnumbered cards can be
 * completed. An owned unnumbered card in a NUMBERED set contributes an id key
 * that matches nothing on that set's (numbered-only) checklist.
 */
export function ownedCardNumbersBySet(
  lines: readonly PortfolioLine[],
): Map<string, Set<string>> {
  const bySet = new Map<string, Set<string>>();
  for (const line of lines) {
    if (line.isSealed || line.cardSet == null) continue;
    const key = setChecklistKey({ id: line.cardId, cardNumber: line.cardNumber });
    if (key == null) continue;
    const set = bySet.get(line.cardSet) ?? new Set<string>();
    set.add(key);
    bySet.set(line.cardSet, set);
  }
  return bySet;
}
