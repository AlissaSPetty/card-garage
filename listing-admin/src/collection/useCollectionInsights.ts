import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import type { PortfolioLine } from "../usePortfolioValuation";
import type { GradedSummaryRow } from "../gradedSummaries";
import { holdingKey, isGraded, isBaseSetNumber, setChecklistKey } from "./collectionMetrics";
import { setChecklistRows } from "../catalogKind";

/**
 * useCollectionInsights.ts — the enrichment reads behind the `/collection`
 * analysis modules (sell-or-grade, movers sparklines, set completion,
 * watchlist). Everything the hero, confidence banner and holdings list need
 * already rides on usePortfolioValuation; this file covers only what does not.
 *
 * Two rules shape it:
 *
 * 1. **Scope to what renders.** Collections run to thousands of holdings, but
 *    the ranked modules show ten rows. Enrichment is fetched for the top
 *    `CANDIDATE_LIMIT` holdings by value, never the whole collection — the
 *    alternative is a multi-megabyte fetch to render a top-10 list.
 * 2. **Chunk every `.in()`.** PostgREST filters travel in the URL; a few
 *    thousand uuids blow past server header limits and fail the whole request.
 *    `chunked()` splits the id list and merges the pages.
 *
 * Tier gating is left to the server. Graded summaries are paid-or-operator by
 * RLS (migration 20260811000000), so a free caller's query returns zero rows
 * rather than an error — the UI renders its locked state from the tier flag,
 * and the query result agreeing is a belt-and-braces consequence, not the gate.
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
// Lowest active BIN per card
// ---------------------------------------------------------------------------

export type BinQuote = {
  cardId: string;
  cardType: string;
  priceCents: number;
  listingUrl: string | null;
  updatedAt: string | null;
};

type BinRow = {
  pokemon_card_image_id: string;
  card_type: string;
  average_price_cents: number | null;
  listing_url: string | null;
  updated_at: string | null;
};

/**
 * Cheapest live eBay BIN per (card, finish).
 *
 * BIN data is deliberately free-tier and even anonymous (migration
 * 20260811000000) because the outbound listing links are the affiliate
 * surface — so this query is never gated. It is a READ of stored rows only:
 * the app has no user-triggered price refresh anywhere (invariant #2), and the
 * card-detail live fetch stays on the card detail page.
 */
export function useLowestBinByHolding(cardIds: readonly string[]) {
  const key = ["collection-bin", cardIds.join(",")] as const;
  return useQuery({
    queryKey: key,
    enabled: cardIds.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Map<string, BinQuote>> => {
      const rows = await chunked(cardIds, async (chunk) => {
        const { data, error } = await supabase
          .from("market_rss_cards")
          .select("pokemon_card_image_id, card_type, average_price_cents, listing_url, updated_at")
          .in("pokemon_card_image_id", chunk);
        if (error) throw new Error(error.message);
        return (data ?? []) as BinRow[];
      });

      const byKey = new Map<string, BinQuote>();
      for (const row of rows) {
        if (row.average_price_cents == null || row.average_price_cents <= 0) continue;
        const k = `${row.pokemon_card_image_id}::${row.card_type}`;
        const existing = byKey.get(k);
        if (existing != null && existing.priceCents <= row.average_price_cents) continue;
        byKey.set(k, {
          cardId: row.pokemon_card_image_id,
          cardType: row.card_type,
          priceCents: row.average_price_cents,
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

export type Liquidity = "liquid" | "slow" | "none";

export function liquidityFor(sales30d: number | undefined): Liquidity {
  if (sales30d == null || sales30d === 0) return "none";
  return sales30d >= LIQUID_SALES_30D ? "liquid" : "slow";
}

export function liquidityLabel(liquidity: Liquidity): string {
  if (liquidity === "liquid") return "● Liquid";
  return liquidity === "slow" ? "Slow" : "No sales";
}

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
// Graded summaries for raw grading candidates
// ---------------------------------------------------------------------------

export type GradedSummaryWithCard = GradedSummaryRow & { pokemon_card_image_id: string };

/**
 * Per-grade sold aggregates for RAW holdings, so "what would this be worth
 * graded" can be answered without guessing. Distinct from the valuation hook's
 * graded query, which covers slabs the user already owns.
 *
 * Paid-or-operator by RLS. A free caller gets an empty map and the module
 * renders its locked state — never a broken one.
 */
export function useGradingCandidateSummaries(cardIds: readonly string[], enabled: boolean) {
  const key = ["collection-grading-candidates", cardIds.join(",")] as const;
  return useQuery({
    queryKey: key,
    enabled: enabled && cardIds.length > 0,
    staleTime: 30 * 60_000,
    queryFn: async (): Promise<Map<string, GradedSummaryWithCard[]>> => {
      const rows = await chunked(cardIds, async (chunk) => {
        const { data, error } = await supabase
          .from("graded_card_sold_summaries")
          .select(
            "pokemon_card_image_id, grading_company, grade, sale_count, average_price_cents, median_price_cents, min_price_cents, max_price_cents, smart_price_cents, smart_price_confidence, market_trend, updated_at",
          )
          .in("pokemon_card_image_id", chunk);
        if (error) throw new Error(error.message);
        return (data ?? []) as GradedSummaryWithCard[];
      });

      const byCard = new Map<string, GradedSummaryWithCard[]>();
      for (const row of rows) {
        const list = byCard.get(row.pokemon_card_image_id) ?? [];
        list.push(row);
        byCard.set(row.pokemon_card_image_id, list);
      }
      return byCard;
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
};

/** Display details for watchlist cards, which by definition are not holdings. */
export function useWatchedCardDetails(cardIds: readonly string[]) {
  const key = ["collection-watched-cards", cardIds.join(",")] as const;
  return useQuery({
    queryKey: key,
    enabled: cardIds.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Map<string, WatchedCard>> => {
      const rows = await chunked(cardIds, async (chunk) => {
        const { data, error } = await supabase
          .from("pokemon_card_images")
          .select("id, name, image_url, card_number, card_set, tcgplayer_price_cents")
          .in("id", chunk);
        if (error) throw new Error(error.message);
        return (data ?? []) as {
          id: string;
          name: string;
          image_url: string | null;
          card_number: string | null;
          card_set: string | null;
          tcgplayer_price_cents: number | null;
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
          },
        ]),
      );
    },
  });
}

// ---------------------------------------------------------------------------
// Sparkline history
// ---------------------------------------------------------------------------

/** Points kept per sparkline — enough to read a shape, cheap enough to fetch. */
export const SPARKLINE_POINTS = 20;

/**
 * Short TCGplayer price series per card, for the movers and holdings
 * sparklines.
 *
 * Price history is a paid feature (MVP-03), so `enabled` must carry the tier
 * check; free users get no series and the rows render without a sparkline
 * rather than with an empty box. Scoped to the handful of cards actually on
 * screen — a per-row history fetch across a 400-row list is not viable.
 */
export function useCardSparklines(cardIds: readonly string[], enabled: boolean) {
  const key = ["collection-sparklines", cardIds.join(",")] as const;
  return useQuery({
    queryKey: key,
    enabled: enabled && cardIds.length > 0,
    staleTime: 30 * 60_000,
    queryFn: async (): Promise<Map<string, number[]>> => {
      const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
      const byCard = new Map<string, number[]>();
      for (const cardId of cardIds) {
        const { data, error } = await supabase
          .from("card_price_history")
          .select("price_cents, observed_at")
          .eq("card_id", cardId)
          .eq("series", "tcgplayer")
          .gte("observed_at", since)
          .order("observed_at", { ascending: true })
          .limit(400);
        if (error) throw new Error(error.message);
        const values = ((data ?? []) as { price_cents: number | null }[])
          .map((r) => r.price_cents)
          .filter((v): v is number => v != null);
        if (values.length >= 2) byCard.set(cardId, downsample(values, SPARKLINE_POINTS));
      }
      return byCard;
    },
  });
}

/**
 * Evenly thin a series to at most `target` points, always keeping the first and
 * last. Sampling rather than averaging keeps the extremes a sparkline exists to
 * show — a smoothed line flattens exactly the spike the user is looking for.
 */
export function downsample(values: readonly number[], target: number): number[] {
  if (values.length <= target) return values.slice();
  const out: number[] = [];
  for (let i = 0; i < target; i++) {
    out.push(values[Math.round((i / (target - 1)) * (values.length - 1))]!);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Composed hook
// ---------------------------------------------------------------------------

export type CollectionInsights = {
  /** Lowest live BIN, keyed by `cardId::cardType`. */
  binByHolding: Map<string, BinQuote>;
  /** 30-day observed sales, keyed by card id. */
  salesByCard: Map<string, number>;
  /** Per-grade sold aggregates for raw grading candidates, keyed by card id. */
  gradedByCard: Map<string, GradedSummaryWithCard[]>;
  /** Card numbers per set, for completion denominators. */
  catalogBySet: Map<string, SetCatalogEntry[]>;
  /** Watchlist card details, keyed by card id. */
  watchedById: Map<string, WatchedCard>;
  /** Short TCG price series per card, keyed by card id (paid only). */
  sparklineByCard: Map<string, number[]>;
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
  /** True when the viewer may read graded prices and price history. */
  hasPaidData: boolean;
  /** Card ids currently rendered in the holdings list, for their sparklines. */
  visibleCardIds: readonly string[];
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
  const { watchedCardIds, hasPaidData, visibleCardIds } = options;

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

  // Grading candidates are RAW holdings only — a slab is already graded, and
  // asking "should you grade this" of a PSA 10 is nonsense.
  const rawCandidateCardIds = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const line of lines) {
      if (isGraded(line) || line.isSealed || seen.has(line.cardId)) continue;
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

  const unownedWatchedIds = useMemo(() => {
    const owned = new Set(lines.map((l) => l.cardId));
    return watchedCardIds.filter((id) => !owned.has(id));
  }, [watchedCardIds, lines]);

  const bin = useLowestBinByHolding(candidateCardIds);
  const velocity = useSalesVelocity(candidateCardIds);
  const graded = useGradingCandidateSummaries(rawCandidateCardIds, hasPaidData);
  const catalog = useSetCatalog(completionSetNames);
  const watched = useWatchedCardDetails(unownedWatchedIds);
  const sparklines = useCardSparklines(visibleCardIds, hasPaidData);

  return {
    binByHolding: asMap<BinQuote>(bin.data),
    salesByCard: asMap<number>(velocity.data),
    gradedByCard: asMap<GradedSummaryWithCard[]>(graded.data),
    catalogBySet: asMap<SetCatalogEntry[]>(catalog.data),
    watchedById: asMap<WatchedCard>(watched.data),
    sparklineByCard: asMap<number[]>(sparklines.data),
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

/**
 * Distinct owned cards in a set under the current keying. Re-exported here so
 * the completion module has one import for both sides of the fraction.
 */
export function ownedInScope(
  cardNumbers: ReadonlySet<string>,
  mode: "base" | "art",
): number {
  if (mode === "art") return cardNumbers.size;
  let count = 0;
  for (const number of cardNumbers) if (isBaseSetNumber(number)) count++;
  return count;
}

/** Stable per-holding lookup key, re-exported so modules import one module. */
export { holdingKey };
