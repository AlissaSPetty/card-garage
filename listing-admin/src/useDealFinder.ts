import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * Deal finder — active BIN listings priced below the same card+finish sold
 * average. Reads the `market_deal_finder` view (migration 20260920000000),
 * which owns every quality gate: BIN freshness, placeholder/low-value comps,
 * a real-sold-source gate (20261021000000 — never an asking-price estimate),
 * a 30-day sold-comp freshness backstop, the sold_comp_ratio_ok sanity check,
 * listing-condition exclusions, and the deal band — at least 20% under the
 * comp AND (when TCGplayer prices the finish) at least 20% under the per-finish
 * TCGplayer market (20261073000000). `bin_price_cents` is the price of the SPECIFIC
 * linked listing (`bin_listing_url`), not a rolling average, so the headline
 * price and discount match what "View on eBay" opens (20261022000000).
 *
 * Read-only, and public like the BIN tables underneath it — no session needed
 * (the eBay links are the affiliate surface, so logged-out visitors see them).
 * Nothing here triggers a fetch of new BIN data; invariant #2's spirit applies.
 */

export type DealRow = {
  pokemon_card_image_id: string;
  card_type: string;
  name: string;
  card_set: string | null;
  card_number: string | null;
  series: string | null;
  rarity: string | null;
  image_url: string | null;
  tcgplayer_price_cents: number | null;
  bin_price_cents: number;
  bin_listing_url: string;
  bin_ebay_item_id: string | null;
  bin_updated_at: string;
  sold_avg_cents: number;
  /**
   * NULL when the comp's source publishes no sale count (PriceCharting returns
   * a bare current aggregate). The comp is still a REAL sold source — the view
   * gates on is_real_sold_source — the COUNT is simply unknown.
   */
  sold_sample_size: number | null;
  sold_source: string | null;
  sold_checked_at: string;
  savings_cents: number;
  discount_pct: number;
  /**
   * The eBay-reported condition of the linked listing (e.g. "Ungraded",
   * "Graded", "New", "Used"). Null when eBay didn't report one, or the row
   * predates capture.
   */
  bin_condition: string | null;
  /**
   * The per-finish TCGplayer market price the deal was also measured against
   * (the listing is at least 20% under it). NULL when TCGplayer has no price for
   * this finish — the deal is then comp-only. `discount_pct` stays vs the comp.
   */
  tcg_market_cents: number | null;
  /**
   * Discount / dollar savings vs the HEADLINE anchor — the LOWER of the comp and
   * `tcg_market_cents` (comp on a tie or when there is no TCGplayer price),
   * computed by the view (20261073000000). These are the numbers DealCard shows
   * and the ones the min-discount filter and discount/savings sorts read, so the
   * badge and the filter can never disagree. Always >= 20 (the band requires
   * >= 20% under both anchors). `discount_pct`/`savings_cents` above stay
   * comp-based and are not used for filtering.
   */
  headline_discount_pct: number;
  headline_savings_cents: number;
  /**
   * The card's release date (override already applied), appended to the view
   * by 20261105000000 (price-discovery PR 7). The view already hides presale /
   * launch-week cards; DealCard uses this to label the rest of the
   * price-discovery window. Optional so older fixtures still type-check.
   */
  set_release_date?: string | null;
};

const DEAL_SELECT =
  "pokemon_card_image_id, card_type, name, card_set, card_number, series, rarity, image_url, tcgplayer_price_cents, bin_price_cents, bin_listing_url, bin_ebay_item_id, bin_updated_at, sold_avg_cents, sold_sample_size, sold_source, sold_checked_at, savings_cents, discount_pct, bin_condition, tcg_market_cents, headline_discount_pct, headline_savings_cents, set_release_date";

export type DealSort = "discount" | "savings" | "price" | "newest" | "oldest";

export type DealFilters = {
  /**
   * Minimum discount percent, measured against the headline (lower) anchor —
   * `headline_discount_pct`, so it is the same number the card's badge shows.
   * The view floors at 20.
   */
  minDiscountPct: number;
  /** Ignore listings under this price — sub-$5 "deals" are noise for most sellers. */
  minPriceCents: number;
  /**
   * Require at least this many observed sales behind the comp.
   *
   * <= 1 means "don't filter" (the UI's "Any sale count" option) and is applied
   * as NO predicate at all — a `.gte(col, 1)` would drop rows whose comp source
   * publishes no count (PriceCharting), which is not what "any" means. At 2+ the
   * user IS asserting an evidence floor, so an unknown count legitimately fails
   * it: we cannot claim a comp meets a bar when nobody published the number.
   */
  minSampleSize: number;
  sort: DealSort;
};

export const DEFAULT_DEAL_FILTERS: DealFilters = {
  minDiscountPct: 20,
  minPriceCents: 500,
  minSampleSize: 2,
  // Recency is the default: a deal is only actionable while the listing is
  // still live, and `bin_updated_at` is the last time the crawl saw it.
  sort: "newest",
};

const PAGE_SIZE = 100;

export function useDealFinder(filters: DealFilters) {
  return useQuery({
    queryKey: ["deal-finder", filters],
    queryFn: async (): Promise<DealRow[]> => {
      let q = supabase
        .from("market_deal_finder")
        .select(DEAL_SELECT)
        .gte("headline_discount_pct", filters.minDiscountPct)
        .gte("bin_price_cents", filters.minPriceCents);

      // See DealFilters.minSampleSize: "any" must not become a NOT NULL filter.
      if (filters.minSampleSize > 1) {
        q = q.gte("sold_sample_size", filters.minSampleSize);
      }

      // "newest"/"oldest" sort on bin_updated_at — the listing's last-seen
      // time, the same value DealCard renders as "seen X ago".
      q =
        filters.sort === "savings"
          ? q.order("headline_savings_cents", { ascending: false })
          : filters.sort === "price"
            ? q.order("bin_price_cents", { ascending: true })
            : filters.sort === "newest"
              ? q.order("bin_updated_at", { ascending: false })
              : filters.sort === "oldest"
                ? q.order("bin_updated_at", { ascending: true })
                : q.order("headline_discount_pct", { ascending: false });

      const { data, error } = await q.limit(PAGE_SIZE);
      if (error) throw new Error(error.message);
      return (data ?? []) as DealRow[];
    },
    staleTime: 5 * 60 * 1000,
  });
}
