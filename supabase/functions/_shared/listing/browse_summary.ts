/**
 * Pure parsers for eBay Browse `item_summary/search` responses — price,
 * shipping, listed date, and the seller-stated condition. No Deno/runtime
 * dependencies (fetch/token/env live in ebay_market.ts), so this is unit-
 * testable from Jest, mirroring browse_item_qty.ts.
 */
import type { ShippingEntry } from "./rss_market.ts";
import { MAX_BROWSE_PRICE_CENTS, MAX_SHIPPING_USD } from "./plausibility.ts";

/** Active BIN listing from Browse `item_summary` search. */
export interface BrowseBinListing {
  itemId: string;
  itemWebUrl: string;
  priceCents: number;
  shipping: ShippingEntry;
  /** ISO date `YYYY-MM-DD` when API provides creation/listing time. */
  listedDate: string | null;
  /**
   * eBay's display condition for the listing (e.g. "Ungraded", "Graded",
   * "New", "Used", "Like New"), verbatim from the Browse `condition` field.
   * null when eBay omits it. Trading-card listings usually read "Ungraded" or
   * "Graded"; this is the SELLER's stated condition, not a verified grade.
   */
  condition: string | null;
}

/** Longest condition string we store — eBay values are short ("Like New"). */
const MAX_CONDITION_LEN = 40;

function shippingEntryFromBrowseSummary(
  item: Record<string, unknown>,
): ShippingEntry {
  const opts = item.shippingOptions;
  if (!Array.isArray(opts) || opts.length === 0) return "unknown";
  const first = opts[0] as Record<string, unknown> | undefined;
  const cost = first?.shippingCost as Record<string, unknown> | undefined;
  const val = cost?.value;
  if (val == null) return "unknown";
  const n = Number.parseFloat(String(val));
  if (Number.isNaN(n)) return "unknown";
  if (n <= 0) return "free";
  if (n > MAX_SHIPPING_USD) return "unknown";
  return Math.round(n * 100);
}

function listedDateFromBrowseSummary(
  item: Record<string, unknown>,
): string | null {
  const raw = item.itemCreationDate ?? item.itemEndDate;
  if (raw == null || typeof raw !== "string") return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/** Extract eBay's display condition string from a Browse item summary. */
function conditionFromBrowseSummary(
  item: Record<string, unknown>,
): string | null {
  const raw = item.condition;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_CONDITION_LEN);
}

export function parseBrowseItemSummaries(
  data: Record<string, unknown>,
): BrowseBinListing[] {
  const summaries = data.itemSummaries;
  if (!Array.isArray(summaries)) return [];

  const items: BrowseBinListing[] = [];
  for (const raw of summaries) {
    const item = raw as Record<string, unknown>;
    const itemId = String(item.itemId ?? "").trim();
    const itemWebUrl = String(item.itemWebUrl ?? "").trim();
    const priceBlock = item.price as Record<string, unknown> | undefined;
    const pv = priceBlock?.value;
    if (!itemId || !itemWebUrl || pv == null) continue;
    const n = Math.round(Number.parseFloat(String(pv)) * 100);
    if (Number.isNaN(n) || n <= 0 || n > MAX_BROWSE_PRICE_CENTS) continue;
    items.push({
      itemId,
      itemWebUrl,
      priceCents: n,
      shipping: shippingEntryFromBrowseSummary(item),
      listedDate: listedDateFromBrowseSummary(item),
      condition: conditionFromBrowseSummary(item),
    });
  }
  return items;
}
