import Papa from "papaparse";
import type { PortfolioLine } from "../usePortfolioValuation";
import type { SubscriptionTier } from "../tierConfig";

/**
 * POST-13 collection CSV export.
 *
 * Scope note (2026-07-25): the story specs an async Edge Function writing to a
 * Storage bucket with a signed URL, for filtered *catalog-wide* exports up to
 * 5,000 rows. That is not what shipped here. This is the collection-subset half,
 * rendered client-side from the rows `usePortfolioValuation()` has already
 * fetched — no Edge Function, no bucket, no job table. Reasons:
 *   - Business rule 1 (never export another user's collection) is already
 *     guaranteed: every read behind PortfolioLine is owner-scoped by RLS.
 *   - The row counts involved are small enough that async generation would add
 *     failure modes without removing any wait.
 * The catalog-wide export (set/rarity/hot-only filters, BIN columns, async job)
 * is still open — build it as `export-pricing-csv` per the story's technical
 * notes when there's demand for it.
 *
 * Column vocabulary deliberately re-uses POST-12's import headers
 * (`name`, `set`, `card_number`, `finish`, `quantity`, `price_paid`) so an
 * exported file round-trips back through CollectionCsvImportModal unchanged —
 * the importer reads by header name and ignores the extra valuation columns.
 */

/** AC #2: Pro tiers capped at 500 rows/run; Shop unlimited. Free cannot export. */
export const EXPORT_ROW_CAP_BY_TIER: Readonly<Record<SubscriptionTier, number>> = {
  free: 0,
  collector_pro: 500,
  seller_pro: 500,
  collector_seller: 500,
  shop: Number.POSITIVE_INFINITY,
};

export function exportRowCapForTier(tier: SubscriptionTier): number {
  return EXPORT_ROW_CAP_BY_TIER[tier] ?? 0;
}

const HEADERS = [
  "name",
  "set",
  "card_number",
  "finish",
  "grading_company",
  "grade",
  "quantity",
  "tcgplayer_market",
  "ebay_sold_avg",
  "unit_value",
  "line_total",
  "price_paid",
  "estimated_cost_basis",
  "unrealized_pnl",
  "value_basis",
] as const;

/** Cents → a bare decimal string ("12.34"), or "" for null. No currency symbol:
 *  Excel/Sheets parse "$12.34" as text in some locales, which breaks SUM(). */
function dollars(cents: number | null | undefined): string {
  return cents == null ? "" : (cents / 100).toFixed(2);
}

function finishLabel(line: PortfolioLine): string {
  // Graded holdings carry the grade identity in their own columns; card_type is
  // the 'Normal' placeholder there, so emitting it as `finish` would be a lie.
  if (line.gradingCompany != null) return "";
  return line.isSealed ? "" : line.cardType;
}

export type CollectionCsvRow = Record<(typeof HEADERS)[number], string>;

export function collectionCsvRows(lines: readonly PortfolioLine[]): CollectionCsvRow[] {
  return lines.map((line) => ({
    name: line.name,
    set: line.cardSet ?? "",
    card_number: line.cardNumber ?? "",
    finish: finishLabel(line),
    grading_company: line.gradingCompany ?? "",
    grade: line.grade ?? "",
    quantity: String(line.quantity),
    tcgplayer_market: dollars(line.tcgUnitCents),
    ebay_sold_avg: dollars(line.soldUnitCents),
    unit_value: dollars(line.unitValueCents),
    line_total: dollars(line.lineTotalCents),
    // `price_paid` is a ROUND-TRIP column: the importer reads it back as a real
    // purchase price. An estimated basis (market value captured at add,
    // 20260923000000) must therefore never be written here — re-importing would
    // launder the estimate into a price the user never paid. It goes to its own
    // non-round-tripping column instead.
    price_paid: line.costBasisEstimated ? "" : dollars(line.costBasisUnitCents),
    estimated_cost_basis: line.costBasisEstimated ? dollars(line.costBasisUnitCents) : "",
    unrealized_pnl: dollars(line.unrealizedPnlCents),
    value_basis: line.valueBasis ?? (line.soldMissing ? "tcgplayer_only" : "blended"),
  }));
}

/** Prepended so Excel opens UTF-8 accents correctly (AC #3) — without it,
 *  "Pokémon" renders as mojibake on Windows Excel. */
const UTF8_BOM = "﻿";

export type SerializedCollectionCsv = {
  csv: string;
  /** Rows actually written (post-cap). */
  rowCount: number;
  /** Rows dropped by the tier cap; 0 when everything fit. */
  omittedCount: number;
};

export function serializeCollectionCsv(
  lines: readonly PortfolioLine[],
  opts: { cap?: number; generatedAt?: string } = {},
): SerializedCollectionCsv {
  const cap = opts.cap ?? Number.POSITIVE_INFINITY;
  const included = Number.isFinite(cap) ? lines.slice(0, Math.max(0, cap)) : [...lines];
  const omittedCount = lines.length - included.length;

  const body = Papa.unparse(
    { fields: [...HEADERS], data: collectionCsvRows(included).map((r) => HEADERS.map((h) => r[h])) },
    { newline: "\r\n" },
  );

  // Business rule 3: attribution as trailing comment rows. Written as `#`-led
  // lines rather than a data row so a re-import (which requires a `name`) skips
  // them instead of trying to match a card called "# Exported from…".
  const stamp = opts.generatedAt ?? new Date().toISOString().slice(0, 10);
  const footer = [
    `# Exported from Card Garage on ${stamp}`,
    "# Prices blend eBay sold averages with TCGplayer market prices. Estimates, not appraisals.",
    "# estimated_cost_basis = market value when the copy was added, used where no purchase price was logged.",
    omittedCount > 0
      ? `# ${omittedCount} row(s) omitted — export is capped at ${cap} rows on your plan.`
      : null,
  ].filter(Boolean);

  return {
    csv: `${UTF8_BOM}${body}\r\n${footer.join("\r\n")}\r\n`,
    rowCount: included.length,
    omittedCount,
  };
}

export function collectionCsvFilename(generatedAt?: string): string {
  return `card-garage-collection-${generatedAt ?? new Date().toISOString().slice(0, 10)}.csv`;
}
