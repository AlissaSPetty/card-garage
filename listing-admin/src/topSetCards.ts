import type { TopSetCard } from "./LatestSetCarousel";
import { collectionStepperFinishes, tcgCardLevelPriceBasis } from "./tcgFinishScope";
import type { TcgPriceBasis } from "./tcgPriceBasis";

/**
 * Ranking for the latest-release "Top cards" carousel (Home + /sets), shared so
 * the two surfaces cannot disagree.
 *
 * The tile shows the card-level `tcgplayer_price_cents`, whose upstream chain is
 * `marketPrice ?? lowPrice…` — so a card with no TCGplayer market price shows a
 * single ASKING listing, and sorting on that column floated those listings to
 * the top (data-audit PR 3: Mew B/RGB ranked #2 at $3,800 on one listing with
 * no market price). Market-backed cards now rank first in price order, and
 * asking-only cards follow them, still in price order, carrying the "Asking"
 * badge. A card whose basis is unknown (`legacy` — no usable by-finish JSON)
 * ranks with the market-backed group: the app's convention for an unknown basis
 * is silence, not an accusation (cf. `tcgPriceBasisBadge`).
 *
 * The carousel is a small fixed list, not a paginated grid, so fetching a
 * slightly larger window (`TOP_SET_CARDS_FETCH_LIMIT`) and re-ranking here does
 * not break the server-pagination rule the grids follow. Measured 2026-10-05 on
 * the newest set (ME: 30th Celebration): 1 asking-only card in the top 100.
 */

export const TOP_SET_CARDS_LIMIT = 20;
export const TOP_SET_CARDS_FETCH_LIMIT = 40;

/** Columns the feature queries must select for `rankTopSetCards`. */
export const TOP_SET_CARDS_SELECT =
  "id, name, image_url, card_number, tcgplayer_price_cents, tcgplayer_prices_by_finish, set_release_date";

export type TopSetCardRow = {
  id: string;
  name: string | null;
  image_url: string | null;
  card_number: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
  set_release_date: string | null;
};

function isAskingBasis(basis: TcgPriceBasis | null): boolean {
  return basis === "low" || basis === "direct";
}

/**
 * Re-rank singles rows (already fetched price-desc) market-backed first, then
 * asking-only, and map them to carousel tiles. Stable within each group, so
 * the fetch's price order survives.
 */
export function rankTopSetCards(
  rows: readonly TopSetCardRow[],
  limit: number = TOP_SET_CARDS_LIMIT,
): TopSetCard[] {
  const tiles = rows.map((c): TopSetCard => {
    const basis = tcgCardLevelPriceBasis(c);
    return {
      id: c.id,
      name: c.name ?? "Card",
      imageUrl: c.image_url,
      cardNumber: c.card_number,
      priceCents: c.tcgplayer_price_cents,
      priceBasis: basis === "legacy" ? null : basis,
      setReleaseDate: c.set_release_date,
      // Quick-add finish (issue #64) — the real active finishes so a
      // holo-only card doesn't get a bogus "Normal" quick-add.
      finishes: collectionStepperFinishes(c),
    };
  });
  const backed = tiles.filter((t) => !isAskingBasis(t.priceBasis ?? null));
  const asking = tiles.filter((t) => isAskingBasis(t.priceBasis ?? null));
  return [...backed, ...asking].slice(0, limit);
}
