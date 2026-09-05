import { addCollectionLot } from "../useCollectionLots";
import { PERSONAL_COLLECTION_TARGET, type CollectionTarget } from "../activeCollection";

export type ResolvedImportRow = {
  cardId: string;
  cardType: string;
  quantity: number;
  priceCents: number | null;
  acquiredAt: string;
};

/**
 * Every row becomes a real lot (mirrors the dashboard's price-paid popover). A
 * row with no price imports with price_cents null — it simply has no cost
 * basis, and the trigger from 20260923000000 records the card's market value at
 * add so the copy still gets a since-added figure. Previously these rows took a
 * bare collection_adjust_quantity bump that created NO lot row, leaving owned
 * quantity with no dated, editable line behind it (the very divergence
 * collection_backfill_unlotted_lots exists to repair).
 */
async function importResolvedRow(
  userId: string,
  row: ResolvedImportRow,
  target: CollectionTarget,
): Promise<void> {
  await addCollectionLot(
    userId,
    row.cardId,
    {
      card_type: row.cardType,
      quantity: row.quantity,
      price_cents: row.priceCents,
      acquired_at: row.acquiredAt,
    },
    target,
  );
}

export type ImportCollectionRowsResult = {
  added: number;
  errors: { index: number; message: string }[];
};

/** Sequential with a small delay between writes — this runs from the browser
 *  against many rows at once, unlike the single-row popover/lot-form paths.
 *
 *  `opts.target` scopes every row to the app's active collection (collaborative
 *  binders); omitted, it imports into the caller's personal collection, which is
 *  the pre-binder behaviour. Note `collection_add_lot()` refuses a shared binder
 *  outright (ZB030 → `LOT_BINDER_UNSUPPORTED`), so a binder import fails loudly
 *  per row and lands in `errors` rather than silently filing the cards in the
 *  personal collection. */
export async function importCollectionRows(
  userId: string,
  rows: ResolvedImportRow[],
  opts?: {
    delayMs?: number;
    onProgress?: (done: number, total: number) => void;
    target?: CollectionTarget;
  },
): Promise<ImportCollectionRowsResult> {
  const delayMs = opts?.delayMs ?? 150;
  const target = opts?.target ?? PERSONAL_COLLECTION_TARGET;
  let added = 0;
  const errors: { index: number; message: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    try {
      await importResolvedRow(userId, rows[i], target);
      added++;
    } catch (e) {
      errors.push({ index: i, message: e instanceof Error ? e.message : "Failed to import row." });
    }
    opts?.onProgress?.(i + 1, rows.length);
    if (delayMs > 0 && i < rows.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return { added, errors };
}
