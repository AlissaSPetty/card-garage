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

/** True when the row carries a printed collector number (non-blank after trim). */
export function hasCardNumber(row: Pick<CatalogKindRow, "card_number">): boolean {
  return (row.card_number ?? "").trim() !== "";
}

/**
 * The rows that make up ONE set's checklist — the "x of N" denominator on
 * every set-completion surface (SetCompletionPage, CardDetailPage's set rank +
 * completion box, the collection quick-view widget, /collection's completion
 * panel).
 *
 * Rule (operator decision, option a — 2026-12-22): a set's checklist is its
 * NUMBERED singles; only when the set has no numbered single at all does it
 * fall back to every single (the unnumbered ones). So:
 *   - My First Battle, Battle Academy, World Championship Decks, Jumbo Cards,
 *     League & Championship Cards, Prize Pack Series Cards… — sets made
 *     entirely of unnumbered cards — get a real checklist instead of an empty
 *     one;
 *   - a main set that also carries a handful of unnumbered basic energies
 *     (9 each in SWSH09 Brilliant Stars, SM Base Set, SM Team Up, SWSH01)
 *     keeps exactly its numbered N — those energies are not part of the
 *     printed set and must not inflate "x of N".
 *
 * Non-singles (sealed product, code cards) never count: the input is filtered
 * with `isSingleCard` first, so callers may pass the set's raw rows as long as
 * they selected `card_number`, `rarity` and `name`. Order is preserved.
 */
export function setChecklistRows<T extends CatalogKindRow>(rows: readonly T[]): T[] {
  const singles = rows.filter(isSingleCard);
  const numbered = singles.filter(hasCardNumber);
  return numbered.length > 0 ? numbered : singles;
}

/**
 * `setChecklistRows` applied per `card_set` for a multi-set fetch. Rows with
 * no `card_set` are dropped (they belong to no checklist). Insertion order of
 * sets and of rows within a set is preserved.
 */
export function setChecklistRowsBySet<T extends CatalogKindRow & { card_set: string | null | undefined }>(
  rows: readonly T[],
): Map<string, T[]> {
  const bySet = new Map<string, T[]>();
  for (const row of rows) {
    if (!row.card_set) continue;
    const list = bySet.get(row.card_set);
    if (list) list.push(row);
    else bySet.set(row.card_set, [row]);
  }
  for (const [setName, list] of bySet) bySet.set(setName, setChecklistRows(list));
  return bySet;
}
