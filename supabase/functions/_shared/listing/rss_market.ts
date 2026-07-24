export type MarketCardType = "Normal" | "Holo" | "Reverse Holo" | "Full Art";

/** `unknown` = RSS text had no parseable shipping (common for rssbay: price only, no +$ line). */
export type ShippingEntry = "free" | "unknown" | number;

const RING = 5;

export function ebayItemIdFromUrl(url: string | null): string | null {
  if (!url) return null;
  const m = url.match(/\/itm\/(\d+)/i);
  return m?.[1] ?? null;
}

/**
 * True when the RSS row points at the same eBay listing as the DB row (item id if present, else exact URL).
 * Used to avoid duplicating price/shipping ring entries when the feed repeats the same item.
 */
export function isSameMarketListingUrl(
  existing: { listing_url: string | null; ebay_item_id: string | null },
  nextUrl: string | null,
  nextEbayId: string | null,
): boolean {
  const prevId =
    (existing.ebay_item_id && String(existing.ebay_item_id).trim()) ||
    ebayItemIdFromUrl(existing.listing_url);
  const nextId =
    (nextEbayId && String(nextEbayId).trim()) || ebayItemIdFromUrl(nextUrl);
  if (prevId && nextId) return prevId === nextId;
  const prevUrl = (existing.listing_url ?? "").trim();
  const nu = (nextUrl ?? "").trim();
  return prevUrl.length > 0 && nu.length > 0 && prevUrl === nu;
}

/** Last `RING` distinct prices, preserving recency (scan from end). */
export function appendUniquePriceRing(
  history: number[],
  nextCents: number,
): number[] {
  const combined = [...history, nextCents];
  const seen = new Set<number>();
  const out: number[] = [];
  for (let i = combined.length - 1; i >= 0 && out.length < RING; i--) {
    const c = combined[i];
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(c);
  }
  return out.reverse();
}

export function appendShippingRing(
  history: ShippingEntry[],
  next: ShippingEntry,
): ShippingEntry[] {
  return [...history, next].slice(-RING);
}

export function averagePriceCents(history: number[]): number | null {
  if (!history.length) return null;
  return Math.round(
    history.reduce((a, b) => a + b, 0) / history.length,
  );
}

export function shippingAverageFromHistory(
  history: ShippingEntry[],
): { free: true } | { free: false; cents: number | null } {
  const nums = history.filter((h): h is number => typeof h === "number");
  if (nums.length > 0) {
    return {
      free: false,
      cents: Math.round(nums.reduce((a, b) => a + b, 0) / nums.length),
    };
  }
  const freeCount = history.filter((h) => h === "free").length;
  const unknownCount = history.filter((h) => h === "unknown").length;
  if (unknownCount > 0 && freeCount === 0) {
    return { free: false, cents: null };
  }
  if (freeCount > 0 && unknownCount === 0) return { free: true };
  if (freeCount > unknownCount) return { free: true };
  if (unknownCount >= freeCount && unknownCount > 0) {
    return { free: false, cents: null };
  }
  return { free: true };
}

export function shippingHistoryToJson(
  history: ShippingEntry[],
): Array<number | string> {
  return history.map((h) =>
    h === "free" ? "free" : h === "unknown" ? "unknown" : h
  );
}

export function shippingHistoryFromJson(
  raw: unknown,
): ShippingEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ShippingEntry[] = [];
  for (const x of raw) {
    if (x === "free" || x === null) out.push("free");
    else if (x === "unknown") out.push("unknown");
    else if (typeof x === "number" && Number.isFinite(x)) out.push(x);
  }
  return out;
}

export function priceHistoryFromJson(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is number =>
    typeof x === "number" && Number.isFinite(x)
  );
}
