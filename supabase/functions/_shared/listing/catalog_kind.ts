/**
 * Catalog membership (Edge / Deno copy): is a `pokemon_card_images` row a
 * SINGLE card?
 *
 * THREE COPIES MUST AGREE:
 *   - SQL:      `public.catalog_is_single(card_number, rarity, name)`
 *               (migration 20261116000000) — the grid view's `is_single`.
 *   - Frontend: `listing-admin/src/catalogKind.ts` `isSingleCard()`.
 *   - Edge:     this file.
 * Pinned together by `__tests__/listingPipeline/catalogKind.test.ts`.
 *
 * A row is a single when it has a printed collector number, OR — for the
 * unnumbered cards (Victory Medals, Jumbo promos, World Championship deck
 * cards, unnumbered energies) — when it carries a rarity that is not
 * "Code Card" on a name that is not a code card. Sealed SKUs never carry a
 * rarity (20261003020000). Code cards are neither single nor sealed.
 *
 * `!isSingleCard(row)` is the Edge "sealed" test (`isSealedProduct()` in
 * market_comps.ts). It is deliberately WIDER than the tight-sealed test
 * (`isTightSealed()` in sealed_unit_class.ts: blank number AND blank rarity
 * AND not a code card): a rarity-'Code Card' row is not-single but not tight
 * sealed either.
 *
 * CALLERS MUST SELECT `rarity` AND `name`. Absent rarity reads as blank, which
 * classifies EVERY unnumbered row as not-single — the pre-20261116000000
 * "blank card_number = sealed" behaviour, silently.
 *
 * Pure module, no Deno deps — Jest-imported directly.
 */
export type CatalogKindRow = {
  card_number: string | null | undefined;
  rarity?: string | null;
  name?: string | null;
};

const CODE_CARD_NAME = /code card/i;

export function isSingleCard(row: CatalogKindRow): boolean {
  if ((row.card_number ?? "").trim() !== "") return true;
  const rarity = (row.rarity ?? "").trim();
  if (rarity === "") return false;
  if (rarity.toLowerCase() === "code card") return false;
  return !CODE_CARD_NAME.test(row.name ?? "");
}
