/**
 * Pure parser for eBay Browse getItem responses — extracts the
 * estimatedSoldQuantity signal used by the observed-sales qty-delta method.
 * No Deno/runtime dependencies so it is unit-testable from Jest.
 */

export type BrowseItemQty = {
  soldQuantity: number | null;
  availableQuantity: number | null;
  priceCents: number | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function nonNegativeInt(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

export function parseBrowseItemQty(body: unknown): BrowseItemQty {
  const item = asRecord(body);
  if (!item) return { soldQuantity: null, availableQuantity: null, priceCents: null };

  let soldQuantity: number | null = null;
  let availableQuantity: number | null = null;
  const avail = item.estimatedAvailabilities;
  if (Array.isArray(avail)) {
    const first = asRecord(avail[0]);
    if (first) {
      soldQuantity = nonNegativeInt(first.estimatedSoldQuantity);
      availableQuantity = nonNegativeInt(first.estimatedAvailableQuantity);
    }
  }

  let priceCents: number | null = null;
  const price = asRecord(item.price);
  if (price) {
    const n = Number.parseFloat(String(price.value ?? ""));
    if (Number.isFinite(n) && n > 0 && n <= 1_000_000) {
      priceCents = Math.round(n * 100);
    }
  }

  return { soldQuantity, availableQuantity, priceCents };
}
