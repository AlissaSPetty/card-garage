import { addCollectionLot } from "../useCollectionLots";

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
async function importResolvedRow(userId: string, row: ResolvedImportRow): Promise<void> {
  await addCollectionLot(userId, row.cardId, {
    card_type: row.cardType,
    quantity: row.quantity,
    price_cents: row.priceCents,
    acquired_at: row.acquiredAt,
  });
}

export type ImportCollectionRowsResult = {
  added: number;
  errors: { index: number; message: string }[];
};

/** Sequential with a small delay between writes — this runs from the browser
 *  against many rows at once, unlike the single-row popover/lot-form paths. */
export async function importCollectionRows(
  userId: string,
  rows: ResolvedImportRow[],
  opts?: { delayMs?: number; onProgress?: (done: number, total: number) => void },
): Promise<ImportCollectionRowsResult> {
  const delayMs = opts?.delayMs ?? 150;
  let added = 0;
  const errors: { index: number; message: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    try {
      await importResolvedRow(userId, rows[i]);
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
