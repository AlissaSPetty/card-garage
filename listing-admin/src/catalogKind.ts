/**
 * Catalog membership: is a `pokemon_card_images` row a SINGLE card?
 *
 * Client mirror of SQL `public.catalog_is_single(card_number, rarity, name)`
 * (migration 20261116000000), which the grid view exposes as
 * `pokemon_card_images_with_market_activity.is_single` and the singles grid
 * filters on (`IS_SINGLE_COLUMN`). Keep the two in agreement.
 *
 * A row is a single when it has a printed collector number, OR — for the
 * unnumbered cards (Victory Medals, Jumbo promos, World Championship deck
 * cards, unnumbered energies) — when it carries a rarity that is not
 * "Code Card" on a name that is not a code card. A rarity is what separates an
 * unnumbered card from sealed product (20261003020000): sealed SKUs never
 * carry one. Code cards (digital redemption slips) are neither single nor
 * sealed; they are hidden on purpose.
 *
 * The complement is used as "sealed" on the collection side
 * (`isSealedProduct`): the only non-single rows are sealed product, code cards
 * and case SKUs, and the latter two cannot be reached from any grid.
 */
export type CatalogKindRow = {
  card_number: string | null | undefined;
  /**
   * Optional so narrow row types compile, but a caller that can see an
   * unnumbered card MUST select it: absent is treated as blank, which
   * classifies every unnumbered row as not-single (the pre-20261116000000
   * blank-card_number behaviour).
   */
  rarity?: string | null;
  name?: string | null;
};

/** The grid-view column backing the singles filter (`.eq(IS_SINGLE_COLUMN, true)`). */
export const IS_SINGLE_COLUMN = "is_single";

const CODE_CARD_NAME = /code card/i;

export function isSingleCard(row: CatalogKindRow): boolean {
  if ((row.card_number ?? "").trim() !== "") return true;
  const rarity = (row.rarity ?? "").trim();
  if (rarity === "") return false;
  if (rarity.toLowerCase() === "code card") return false;
  return !CODE_CARD_NAME.test(row.name ?? "");
}
