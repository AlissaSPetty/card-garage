import { MAX_LOT_PRICE_CENTS } from "./useCollectionLots";

export const MAX_LOT_PRICE_DOLLARS = MAX_LOT_PRICE_CENTS / 100;

export type LotPriceParseResult =
  | { cents: number }
  | { error: string }
  | { empty: true };

/**
 * Parses a raw price-input string (dollars) into lot price_cents. Consolidates
 * the trim/parse/range validation duplicated across CardDetailPage's raw
 * finish add-with-price flow and the graded Save-Card handler: blank input is
 * an unpriced quick-add ("empty"), a non-numeric/negative value is an error,
 * and a value over MAX_LOT_PRICE_DOLLARS is also an error.
 */
export function parseLotPriceInput(raw: string): LotPriceParseResult {
  const trimmed = raw.trim();
  if (trimmed === "") return { empty: true };
  const dollars = parseFloat(trimmed);
  if (isNaN(dollars) || dollars < 0) {
    return { error: "Enter a valid price." };
  }
  if (dollars > MAX_LOT_PRICE_DOLLARS) {
    return { error: `Price must be $${MAX_LOT_PRICE_DOLLARS.toLocaleString()} or less.` };
  }
  return { cents: Math.round(dollars * 100) };
}
