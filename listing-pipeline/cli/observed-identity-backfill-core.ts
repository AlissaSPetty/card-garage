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
import * as unitNamespace from "../../supabase/functions/_shared/listing/sealed_unit_class.ts";

// The Edge module lives outside this ESM package, so tsx may load it as
// CommonJS (named exports under `default`). Same helper either way.
const qty = ((qtyNamespace as unknown as { default?: typeof qtyNamespace }).default ??
  qtyNamespace) as typeof qtyNamespace;
const unit = ((unitNamespace as unknown as { default?: typeof unitNamespace }).default ??
  unitNamespace) as typeof unitNamespace;

export type BackfillSale = {
  id: string;
  pokemon_card_image_id: string;
  ebay_item_id: string | null;
  /**
   * market_observed_sales.listing_title (20261111000000): the title the qty
   * poll judged at detection time. When present the sale is re-judged from it
   * with zero eBay calls. Absent on rows recorded before that migration.
   */
  listing_title?: string | null;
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

/**
 * sealed-unit-identity: the item → title map from the sales' OWN stored
 * listing_title (zero eBay calls). Preferred over the market_rss_cards join —
 * it is the exact text the qty poll saw for THAT listing.
 */
export function storedSaleTitles(sales: readonly BackfillSale[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of sales) {
    const t = (s.listing_title ?? "").trim();
    if (s.ebay_item_id && t && !out.has(s.ebay_item_id)) out.set(s.ebay_item_id, t);
  }
  return out;
}

/** Title sources in priority order: the sale's own stored title, then market_rss_cards. */
export function mergeTitleSources(
  own: ReadonlyMap<string, string>,
  rss: ReadonlyMap<string, string>,
): Map<string, string> {
  const out = new Map(rss);
  for (const [k, v] of own) out.set(k, v);
  return out;
}

/**
 * `--sealed-only`: keep only sales whose card is TIGHT sealed (blank number,
 * blank rarity, not a code card) — the only products the sealed unit /
 * accessory rules can re-judge. Sales on an unknown card are dropped.
 */
export function sealedOnlySales(
  sales: readonly BackfillSale[],
  cardById: ReadonlyMap<string, BackfillCard>,
): BackfillSale[] {
  return sales.filter((s) => {
    const c = cardById.get(s.pokemon_card_image_id);
    return c != null && unit.isTightSealed(c.name, c.card_number, c.rarity);
  });
}

/**
 * Sales of `itemId` that should get the getItem title stored in
 * listing_title (only those still without one — never overwrite).
 */
export function salesNeedingTitle(
  sales: readonly BackfillSale[],
  itemId: string,
): string[] {
  return sales
    .filter((s) => s.ebay_item_id === itemId && !(s.listing_title ?? "").trim())
    .map((s) => s.id);
}
