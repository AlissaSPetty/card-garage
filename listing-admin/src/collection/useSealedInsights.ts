import { useMemo } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { chunkedIn } from "../idChunks";
import { fetchRetailPriceSources } from "../retailPriceSource";
import type { PortfolioLine } from "../usePortfolioValuation";
import { asMap } from "./useCollectionInsights";
import type { OwnershipMode } from "./collectionMetrics";
import type { SealedGhostRow } from "./sealedMetrics";

/**
 * useSealedInsights.ts — the one enrichment read behind the Sealed scope of
 * `/collection`.
 *
 * Everything the sealed hero, confidence banner, movers and hold-time modules
 * need already rides on usePortfolioValuation. What does not exist there is the
 * *product taxonomy*: which product line a sealed holding belongs to, and its
 * MSRP. Both live on `pokemon_sealed_products_browse`, whose `category` column
 * is computed by `public.sealed_product_category()` in SQL — read it from the
 * view rather than re-deriving it from product names in TypeScript.
 *
 * Two conventions carry over from useCollectionInsights, and both are load-
 * bearing:
 *
 * 1. **Chunk every `.in()`.** A PostgREST filter travels in the request URL; one
 *    `.in()` over a whole collection died with `URI too long` at ~250 ids and
 *    took the entire page down. `chunkedIn()` splits the list and pages each
 *    chunk to the end.
 * 2. **Return Maps, read them through `asMap()`.** Query results round-trip
 *    through IndexedDB; a cache entry written by an older build hydrates as a
 *    plain object, which is what produced "…get is not a function".
 *
 * The view is `security_invoker` over anon-readable `pokemon_card_images`
 * (migration 20260810000000), so no tier gate applies — sealed catalog data is
 * public product data, same posture as BIN.
 */

/** Rows per page of the ALL SEALED ghost list. */
export const GHOST_PAGE_SIZE = 25;

const SEALED_SELECT = "id, name, category, retail_price_cents, is_unreleased, tcgplayer_price_cents";

type SealedRow = {
  id: string;
  name: string;
  category: string | null;
  retail_price_cents: number | null;
  is_unreleased: boolean | null;
  tcgplayer_price_cents: number | null;
};

export type SealedMeta = {
  category: string | null;
  retailPriceCents: number | null;
  /** `retail_price_source`; 'type_default' means the MSRP is an estimate. */
  retailPriceSource: string | null;
  isUnreleased: boolean | null;
};

// ---------------------------------------------------------------------------
// Enrichment for owned products
// ---------------------------------------------------------------------------

/**
 * Product-line and MSRP for the sealed products the collector owns.
 *
 * A holding with no row back is expected, not an error. Ownership is decided by
 * `PortfolioLine.isSealed` (a blank card_number) while this view additionally
 * excludes bulk `case`/`display` SKUs, so an owned "Booster Box Case" has
 * sealed value and no row here. `sealedMetrics` treats the absence as the
 * uncategorised "Other" bucket. Do NOT tighten the ownership predicate to
 * match the view — it must never drop something the collector owns.
 */
export function useSealedProductMeta(cardIds: readonly string[], enabled: boolean) {
  const key = ["collection-sealed-meta", cardIds.join(",")] as const;
  return useQuery({
    queryKey: key,
    enabled: enabled && cardIds.length > 0,
    // Product taxonomy and MSRP are hand-maintained and effectively static;
    // there is nothing to gain from refetching them inside a session.
    staleTime: 60 * 60_000,
    queryFn: async (): Promise<Map<string, SealedMeta>> => {
      const rows = await chunkedIn(cardIds, async (chunk, from, to) => {
        const { data, error } = await supabase
          .from("pokemon_sealed_products_browse")
          .select(SEALED_SELECT)
          // Paging is only sound over a total order, and id is the unique key.
          .order("id")
          .in("id", chunk)
          .range(from, to);
        if (error) throw new Error(error.message);
        return (data ?? []) as SealedRow[];
      });

      const sources = await fetchRetailPriceSources(rows);
      const byId = new Map<string, SealedMeta>();
      for (const row of rows) {
        byId.set(row.id, {
          category: row.category,
          retailPriceCents: row.retail_price_cents,
          retailPriceSource: sources.get(row.id) ?? null,
          isUnreleased: row.is_unreleased,
        });
      }
      return byId;
    },
  });
}

// ---------------------------------------------------------------------------
// Ghost rows — the tracked catalog the collector does not own
// ---------------------------------------------------------------------------

export type SealedGhostPage = {
  rows: SealedGhostRow[];
  /** Total tracked sealed products, for the footer count. */
  total: number;
};

/**
 * A page of the sealed catalog, for ALL SEALED.
 *
 * Owned ids are excluded **client-side**, not with a `not.in` filter: the owned
 * list is unbounded and would blow the same URL limit that `chunkedIn` exists
 * to avoid. Same reasoning as the quick-add search, which over-fetches and then
 * filters. The consequence is that a page can come back slightly short after
 * the owned rows are removed; that is preferable to refilling, which would
 * shift every later page's offset.
 *
 * The catalog is ~4,400 products, so this is genuinely paged rather than
 * fetched whole — ordered by price so the first page is the part of the catalog
 * worth seeing, with `id` as the unique tiebreak (paging without a total order
 * silently drifts rows between pages).
 *
 * `page` requests a cumulative range (rows 0…page*SIZE) rather than one slice,
 * because LOAD MORE appends: a per-slice query would need the caller to
 * accumulate pages by hand and would re-introduce the drift that the total
 * order exists to prevent.
 */
export function useSealedGhostPage(
  page: number,
  ownedCardIds: ReadonlySet<string>,
  enabled: boolean,
) {
  const key = ["collection-sealed-ghosts", page] as const;
  return useQuery({
    queryKey: key,
    enabled,
    staleTime: 30 * 60_000,
    // LOAD MORE should extend a list, not blank it back to a skeleton.
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<SealedGhostPage> => {
      const { data, error, count } = await supabase
        .from("pokemon_sealed_products_browse")
        .select(SEALED_SELECT, { count: "exact" })
        .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
        .order("id")
        .range(0, page * GHOST_PAGE_SIZE - 1);
      if (error) throw new Error(error.message);
      const rows = ((data ?? []) as SealedRow[]).map((row) => ({
        id: row.id,
        name: row.name,
        category: row.category,
        priceCents: row.tcgplayer_price_cents,
        retailPriceCents: row.retail_price_cents,
      }));
      return { rows, total: count ?? 0 };
    },
    select: (data): SealedGhostPage => ({
      rows: data.rows.filter((row) => !ownedCardIds.has(row.id)),
      total: data.total,
    }),
  });
}

// ---------------------------------------------------------------------------
// Public hook
// ---------------------------------------------------------------------------

export type SealedInsightsOptions = {
  /** False under any scope but Sealed — every query below stays unfired. */
  enabled: boolean;
  ownership: OwnershipMode;
  /** 1-based ghost-row page; ignored under `owned`. */
  page: number;
};

export type SealedInsights = {
  metaByCardId: ReadonlyMap<string, SealedMeta>;
  ghostRows: SealedGhostRow[];
  /** Total tracked sealed products, for the footer count. */
  ghostTotal: number;
  isLoading: boolean;
};

/**
 * One call for the Sealed scope's enrichment. Fires nothing at all under
 * Singles or All — the taxonomy has no consumer there, and the sealed catalog
 * query is a full-table count.
 */
export function useSealedInsights(
  lines: readonly PortfolioLine[],
  options: SealedInsightsOptions,
): SealedInsights {
  const { enabled, ownership, page } = options;

  const ownedIds = useMemo(
    () => Array.from(new Set(lines.map((line) => line.cardId))).sort(),
    [lines],
  );
  const ownedIdSet = useMemo(() => new Set(ownedIds), [ownedIds]);

  const metaQuery = useSealedProductMeta(ownedIds, enabled);
  const ghostQuery = useSealedGhostPage(page, ownedIdSet, enabled && ownership === "all");

  const metaByCardId = useMemo(() => asMap<SealedMeta>(metaQuery.data), [metaQuery.data]);

  return {
    metaByCardId,
    ghostRows: ghostQuery.data?.rows ?? [],
    ghostTotal: ghostQuery.data?.total ?? 0,
    // Ghost loading is deliberately excluded: the holdings a collector owns
    // must not wait on the catalog page beside them.
    isLoading: metaQuery.isLoading,
  };
}
