import { supabase } from "../supabaseClient";
import { addCollectionLot } from "../useCollectionLots";

export type ResolvedImportRow = {
  cardId: string;
  cardType: string;
  quantity: number;
  priceCents: number | null;
  acquiredAt: string;
};

/** Price present → a cost-basis lot (mirrors the dashboard's price-paid popover);
 *  no price → a plain quantity bump, same as the +/- stepper. */
async function importResolvedRow(userId: string, row: ResolvedImportRow): Promise<void> {
  if (row.priceCents != null) {
    await addCollectionLot(userId, row.cardId, {
      card_type: row.cardType,
      quantity: row.quantity,
      price_cents: row.priceCents,
      acquired_at: row.acquiredAt,
    });
    return;
  }
  const { error } = await supabase.rpc("collection_adjust_quantity", {
    p_card_id: row.cardId,
    p_card_type: row.cardType,
    p_delta: row.quantity,
  });
  if (error) throw error;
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
