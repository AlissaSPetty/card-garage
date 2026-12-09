/**
 * Pure core of backfill-observed-identity.ts (sold-listing-identity, plan G2).
 * No I/O, no env — Jest-tested in
 * __tests__/listingPipeline/observedIdentityBackfill.test.ts.
 *
 * Judges past market_observed_sales rows by their listing TITLE with the same
 * rule the qty poll now applies live (qtyPollListingMismatch() →
 * listingMismatchReason(), isSealed = blank card_number).
 */
import * as qtyNamespace from "../../supabase/functions/_shared/listing/browse_item_qty.ts";

// The Edge module lives outside this ESM package, so tsx may load it as
// CommonJS (named exports under `default`). Same helper either way.
const qty = ((qtyNamespace as unknown as { default?: typeof qtyNamespace }).default ??
  qtyNamespace) as typeof qtyNamespace;

export type BackfillSale = {
  id: string;
  pokemon_card_image_id: string;
  ebay_item_id: string | null;
};

export type BackfillCard = {
  id: string;
  name: string | null;
  card_set: string | null;
  card_number: string | null;
  rarity: string | null;
};

export type SaleFlag = { saleId: string; itemId: string; reason: string };

export type JudgeResult = {
  /** Sales whose title FAILS — to be flagged. */
  flags: SaleFlag[];
  /** Item ids that had a title to judge (pass or fail) — done, no getItem needed. */
  judgedItems: Set<string>;
};

/**
 * Judge every sale whose item has a known title. A sale is judged against ITS
 * OWN card (an item id is per listing; the title is the listing's). Sales with
 * no title stay unjudged (not in judgedItems) and no card → unjudged too.
 */
export function judgeSalesByTitle(
  sales: readonly BackfillSale[],
  titleByItem: ReadonlyMap<string, string>,
  cardById: ReadonlyMap<string, BackfillCard>,
): JudgeResult {
  const flags: SaleFlag[] = [];
  const judgedItems = new Set<string>();
  for (const s of sales) {
    if (!s.ebay_item_id) continue;
    const title = titleByItem.get(s.ebay_item_id);
    const card = cardById.get(s.pokemon_card_image_id);
    if (!title || !card) continue;
    judgedItems.add(s.ebay_item_id);
    const reason = qty.qtyPollListingMismatch(title, card);
    if (reason) flags.push({ saleId: s.id, itemId: s.ebay_item_id, reason });
  }
  return { flags, judgedItems };
}

/**
 * Item ids still needing a getItem: distinct, not judged by the free join,
 * not known-ended (market_listing_qty_ended → getItem would 404), not already
 * handled by an earlier run (state file: judged, or 404/410). Stable order so
 * successive runs walk the same list.
 */
export function itemsNeedingGetItem(
  sales: readonly BackfillSale[],
  judgedItems: ReadonlySet<string>,
  endedItems: ReadonlySet<string>,
  doneItems: ReadonlySet<string>,
): string[] {
  const out = new Set<string>();
  for (const s of sales) {
    const id = s.ebay_item_id;
    if (!id || judgedItems.has(id) || endedItems.has(id) || doneItems.has(id)) continue;
    out.add(id);
  }
  return [...out].sort();
}

export type GetItemOutcome = "gone" | "retry" | "unjudgeable" | "judge";

/**
 * What one getItem response means for the backfill. Every outcome except
 * "retry" is final — the item id is marked done so later runs never spend
 * another budget call on it:
 *   gone        — 404/410, ended; left unflagged.
 *   unjudgeable — 200 with no title; nothing to judge, left unflagged.
 *   judge       — 200 with a title.
 *   retry       — any other status (transient); left for a later run.
 */
export function getItemOutcome(status: number, title: string | null): GetItemOutcome {
  if (status === 404 || status === 410) return "gone";
  if (status < 200 || status >= 300) return "retry";
  return title ? "judge" : "unjudgeable";
}

/** getItem body → title (null when absent). */
export function getItemTitle(body: unknown): string | null {
  return qty.parseBrowseItemQty(body).title;
}
