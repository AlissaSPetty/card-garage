import type { TcgFinish } from "./tcgFinishScope";

export type BinRow = {
  id: string;
  card_type: string;
  average_price_cents: number | null;
  updated_at: string | null;
  listing_url: string | null;
  price_cents_history: unknown;
  ebay_item_id: string | null;
  rss_title: string | null;
};

export type BinObservationRow = {
  card_type: string;
  price_cents: number;
  ebay_item_id: string | null;
  observed_at: string;
  rss_title: string | null;
};

export type LinkedBinSample = {
  price_cents: number;
  href: string;
  title: string;
  /** Raw Browse-style item id ("v1|<num>|0"), same shape market_deal_finder's
   *  bin_ebay_item_id carries — both read the identical source columns
   *  unmodified, so MarkSoldControl can pass this straight through. Null when
   *  the source row has none (nothing to verify a sale against). */
  ebay_item_id: string | null;
};

function priceHistoryNums(h: unknown): number[] {
  if (!Array.isArray(h)) return [];
  return h.filter((x): x is number => typeof x === "number");
}

function listingTitleForObservation(r: BinObservationRow): string {
  const t = r.rss_title?.trim();
  if (t) return t;
  const id = r.ebay_item_id?.trim();
  if (id) return `eBay item ${id}`;
  return "eBay listing";
}

function normalizeListingUrl(raw: string): string {
  const t = raw.trim();
  if (!t) return t;
  if (/^https?:\/\//i.test(t)) return t;
  if (t.startsWith("//")) return `https:${t}`;
  if (/^(?:www\.)?ebay\.com\b/i.test(t)) return `https://${t}`;
  return t;
}

/** Browse API item ids are composite ("v1|198456289321|0") — the middle
 *  segment is the legacy numeric id eBay item URLs are keyed on. Observations
 *  no longer store a listing_url (it was 60% of that table's heap and fully
 *  derivable from the item id), so links are reconstructed here. */
export function ebayItemUrlFromItemId(id: string): string {
  const m = id.match(/^v\d+\|(\d+)\|\d+$/i);
  return `https://www.ebay.com/itm/${encodeURIComponent(m ? m[1] : id)}`;
}

function ebayListingHref(row: {
  listing_url?: string | null;
  ebay_item_id: string | null;
}): string | null {
  const u = row.listing_url?.trim();
  if (u) return normalizeListingUrl(u);
  const id = row.ebay_item_id?.trim();
  if (id) return ebayItemUrlFromItemId(id);
  return null;
}

function linkedSamplesFromObservations(
  rows: BinObservationRow[],
  finish: string,
  max = 5,
): LinkedBinSample[] {
  const filtered = rows.filter((r) => r.card_type === finish);
  const seenHrefs = new Set<string>();
  const newestDistinctFirst: LinkedBinSample[] = [];
  for (const r of filtered) {
    const href = ebayListingHref(r);
    if (!href) continue;
    if (seenHrefs.has(href)) continue;
    seenHrefs.add(href);
    newestDistinctFirst.push({
      price_cents: r.price_cents,
      href,
      title: listingTitleForObservation(r),
      ebay_item_id: r.ebay_item_id?.trim() || null,
    });
    if (newestDistinctFirst.length >= max) break;
  }
  return newestDistinctFirst.slice().reverse();
}

function linkedSamplesForFinish(
  finish: TcgFinish,
  observations: BinObservationRow[],
  binRow: BinRow | undefined,
): LinkedBinSample[] {
  const fromObs = linkedSamplesFromObservations(observations, finish, 5);
  if (fromObs.length > 0) return fromObs;
  const href = ebayListingHref(
    binRow ?? { listing_url: null, ebay_item_id: null },
  );
  const prices = priceHistoryNums(binRow?.price_cents_history);
  const latestPrice = prices.length > 0 ? prices[prices.length - 1] : null;
  if (!href || latestPrice == null) return [];
  const title =
    binRow?.rss_title?.trim() ||
    (binRow?.ebay_item_id ? `eBay item ${binRow.ebay_item_id}` : "eBay listing");
  return [
    {
      price_cents: latestPrice,
      href,
      title,
      ebay_item_id: binRow?.ebay_item_id?.trim() || null,
    },
  ];
}

export function allLinkedBinSamples(
  finishes: TcgFinish[],
  observations: BinObservationRow[],
  binByFinish: Record<string, BinRow>,
): Array<LinkedBinSample & { finish: string }> {
  const all: Array<LinkedBinSample & { finish: string }> = [];
  for (const finish of finishes) {
    for (const s of linkedSamplesForFinish(finish, observations, binByFinish[finish])) {
      all.push({ ...s, finish });
    }
  }
  return all.sort((a, b) => a.price_cents - b.price_cents);
}
