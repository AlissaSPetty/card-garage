/**
 * Pure parser for eBay Finding API findCompletedItems response bodies.
 *
 * No Deno/runtime dependencies so it is unit-testable from Jest. The caller
 * (ebay_market.ts) decides retry/throw behavior from the returned kind:
 *   - "error": throttle (ack=Failure), HTML body, or malformed payload —
 *     retryable, carries no market signal, must never be recorded as empty.
 *   - "empty": verified clean empty (ack=Success/Warning, zero items).
 *   - "data":  aggregates over valid UNGRADED sold items. Items arrive in
 *     EndTimeSoonest order, so the first valid item is the most recent sale.
 *     Graded listings (PSA/CGC/BGS/SGC/BCCG) are separated into gradedItems
 *     for storage in graded_card_sold_comps rather than the main average.
 */
import { detectGradedInfo } from "./graded_detect.ts";

export type GradedSoldItem = {
  grading_company: string;
  grade: string;
  price_cents: number;
  sold_at: string | null;
  ebay_item_id: string | null;
};

export type FindingSoldParse =
  | { kind: "error"; reason: string }
  | { kind: "empty"; ack: string }
  | {
    kind: "data";
    ack: string;
    averageCents: number;
    sampleSize: number;
    minCents: number;
    maxCents: number;
    mostRecentSoldCents: number | null;
    mostRecentSoldEndAt: string | null;
    gradedItems: GradedSoldItem[];
  };

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : undefined;
}

function itemPriceCents(item: Record<string, unknown>): number | null {
  const sellingStatus = first(item.sellingStatus) as
    | Record<string, unknown>
    | undefined;
  const priceObj = first(sellingStatus?.convertedCurrentPrice) as
    | Record<string, unknown>
    | undefined;
  const n = Number.parseFloat(String(priceObj?.__value__ ?? ""));
  if (Number.isNaN(n) || n <= 0 || n > 1_000_000) return null;
  return Math.round(n * 100);
}

function itemEndTimeIso(item: Record<string, unknown>): string | null {
  const listingInfo = first(item.listingInfo) as
    | Record<string, unknown>
    | undefined;
  const raw = first(listingInfo?.endTime);
  if (typeof raw !== "string") return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function itemTitle(item: Record<string, unknown>): string {
  const t = first(item.title);
  return typeof t === "string" ? t.trim() : "";
}

function itemId(item: Record<string, unknown>): string | null {
  const raw = first(item.itemId);
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (typeof raw === "number") return String(raw);
  return null;
}

export function parseFindingSoldBody(bodyText: string): FindingSoldParse {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    // eBay intermittently serves HTML error pages with HTTP 200.
    return {
      kind: "error",
      reason: `finding_non_json_response:${bodyText.slice(0, 80)}`,
    };
  }

  const resp = first(data["findCompletedItemsResponse"]) as
    | Record<string, unknown>
    | undefined;
  const ack = String(first(resp?.ack) ?? "").toLowerCase();

  // ack=Failure (e.g. errorId 10001 rate limiting) is a retryable error, NOT
  // "no sold items" — a throttled response carries no market signal and must
  // never erase stored data or park a card dormant.
  if (!resp || (ack !== "success" && ack !== "warning")) {
    const errBlob = JSON.stringify(resp?.errorMessage ?? data).slice(0, 120);
    return { kind: "error", reason: `finding_ack_${ack || "missing"}:${errBlob}` };
  }

  const searchResult = first(resp.searchResult) as
    | Record<string, unknown>
    | undefined;
  const rawItems = (searchResult?.item as unknown[]) ?? [];

  const cents: number[] = [];
  const gradedItems: GradedSoldItem[] = [];
  let mostRecentSoldCents: number | null = null;
  let mostRecentSoldEndAt: string | null = null;
  for (const raw of rawItems) {
    const item = raw as Record<string, unknown>;
    const price = itemPriceCents(item);
    if (price == null) continue;
    const title = itemTitle(item);
    const graded = detectGradedInfo(title);
    if (graded) {
      gradedItems.push({
        grading_company: graded.company,
        grade: graded.grade,
        price_cents: price,
        sold_at: itemEndTimeIso(item),
        ebay_item_id: itemId(item),
      });
      continue;
    }
    if (cents.length === 0) {
      mostRecentSoldCents = price;
      mostRecentSoldEndAt = itemEndTimeIso(item);
    }
    cents.push(price);
  }

  if (cents.length === 0) {
    return { kind: "empty", ack };
  }

  return {
    kind: "data",
    ack,
    averageCents: Math.round(cents.reduce((sum, p) => sum + p, 0) / cents.length),
    sampleSize: cents.length,
    minCents: Math.min(...cents),
    maxCents: Math.max(...cents),
    mostRecentSoldCents,
    mostRecentSoldEndAt,
    gradedItems,
  };
}
