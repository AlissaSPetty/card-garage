/**
 * sealedMetrics.ts — pure derivations behind the Sealed scope of `/collection`,
 * built to `docs/design/sealed-handoff/SEALED_HANDOFF.md`.
 *
 * Same contract as collectionMetrics.ts: `PortfolioLine[]` (plus the enrichment
 * rows from useSealedInsights) in, plain data out. No queries, no React.
 * `*Cents` is always an integer count of cents; percentages are 0–100.
 *
 * Sealed is priced per product, not per card — finish, rarity, grading and set
 * completion have no meaning here, and none of them appear below.
 */

import { msrpDisplay } from "../msrpComparison";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  holdingGrowthPct,
  tcgMarketBackedBasis,
  withRemainder,
  type OwnershipMode,
  type ValueSlice,
} from "./collectionMetrics";

// ---------------------------------------------------------------------------
// Product lines
// ---------------------------------------------------------------------------

/**
 * The six category ids `public.sealed_product_category()` can return, plus the
 * `null` bucket, mapped to display names.
 *
 * **The single source for every product-line label on the view** — the donut,
 * the bars and the holdings groups must never disagree about what a line is
 * called. The ids themselves are computed in SQL and read off
 * `pokemon_sealed_products_browse.category`; do NOT re-derive them from product
 * names in TypeScript, which would make this a fourth sync site (cf. the finish
 * tri-sync invariant).
 *
 * The `null` bucket is large and real — Build & Battle boxes, blisters, premium
 * collections — and additionally catches an owned product with no enrichment
 * row at all (see `sealedMetaFor`). "Other" is an honest name for both.
 */
export const SEALED_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  booster_box: "Booster boxes",
  elite_trainer_box: "Elite Trainer Boxes",
  booster_bundle: "Booster bundles",
  collection_tin: "Tins",
  single_pack: "Single packs",
  retail_stores: "Retail exclusives",
};

/** The label for an uncategorised product. Also the fallback for an unknown id. */
export const SEALED_OTHER_LABEL = "Other";

/** Key used for the uncategorised bucket, so it can never collide with a category id. */
export const SEALED_OTHER_KEY = "__other__";

export function sealedCategoryLabel(category: string | null | undefined): string {
  if (category == null) return SEALED_OTHER_LABEL;
  return SEALED_CATEGORY_LABELS[category] ?? SEALED_OTHER_LABEL;
}

export function sealedCategoryKey(category: string | null | undefined): string {
  if (category == null) return SEALED_OTHER_KEY;
  return category in SEALED_CATEGORY_LABELS ? category : SEALED_OTHER_KEY;
}

/**
 * Enrichment a sealed holding may or may not have.
 *
 * A holding with no row is normal, not an error: ownership is decided by
 * `PortfolioLine.isSealed` (a blank card_number), while the sealed catalog view
 * additionally excludes bulk `case`/`display` SKUs. So an owned "Booster Box
 * Case" counts as sealed value and has no catalog row. Keeping the looser
 * ownership predicate is deliberate — it must never drop something the
 * collector owns — and the missing row lands in Other.
 */
export type SealedMetaLike = {
  category: string | null;
  retailPriceCents: number | null;
  retailPriceSource?: string | null;
};

function metaFor(
  line: PortfolioLine,
  metaByCardId: ReadonlyMap<string, SealedMetaLike>,
): SealedMetaLike | undefined {
  return metaByCardId.get(line.cardId);
}

// ---------------------------------------------------------------------------
// Value by product line — donut + bars
// ---------------------------------------------------------------------------

/**
 * Sealed value grouped by product line, richest first.
 *
 * Returns a `ValueSlice[]` so it drops straight into the shipped donut and bar
 * components. `cardCount` counts distinct products; `setCount` is always 0 —
 * sets have no meaning for sealed and no consumer under this scope reads it.
 */
export function sealedValueByLine(
  lines: readonly PortfolioLine[],
  metaByCardId: ReadonlyMap<string, SealedMetaLike>,
): ValueSlice[] {
  const totalCents = lines.reduce((sum, line) => sum + line.lineTotalCents, 0);
  const buckets = new Map<string, { name: string; valueCents: number; products: Set<string> }>();

  for (const line of lines) {
    const category = metaFor(line, metaByCardId)?.category ?? null;
    const key = sealedCategoryKey(category);
    const bucket = buckets.get(key) ?? {
      name: sealedCategoryLabel(category),
      valueCents: 0,
      products: new Set<string>(),
    };
    bucket.valueCents += line.lineTotalCents;
    bucket.products.add(line.cardId);
    buckets.set(key, bucket);
  }

  return Array.from(buckets, ([key, bucket]) => ({
    key,
    name: bucket.name,
    valueCents: bucket.valueCents,
    pct: totalCents > 0 ? (bucket.valueCents / totalCents) * 100 : 0,
    cardCount: bucket.products.size,
    setCount: 0,
  })).sort((a, b) => b.valueCents - a.valueCents);
}

/**
 * The donut's slice list. Sealed can produce seven groups (six categories plus
 * Other) against the donut's five tone slots, so the tail folds into the
 * shipped explicit "+ N more" remainder rather than inventing a sixth tone —
 * the palette's ordinal greys are bound to rank and adding a step would break
 * the documented ramp.
 */
export function sealedDonutSlices(slices: readonly ValueSlice[], keep: number): ValueSlice[] {
  return withRemainder(slices, keep);
}

// ---------------------------------------------------------------------------
// Hold time
// ---------------------------------------------------------------------------

const MS_PER_MONTH = 30.436875 * 24 * 60 * 60 * 1000;

/**
 * Whole months a holding has been held, or null when its acquisition date is
 * unknown. Unknown is not zero: a holding with no lot date has no hold story,
 * and rendering it as "0 months" invents one.
 *
 * A date in the future (a mistyped acquisition) clamps to 0 rather than going
 * negative.
 */
export function holdMonths(acquiredAt: string | null | undefined, nowMs: number): number | null {
  if (acquiredAt == null) return null;
  const ms = Date.parse(acquiredAt);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((nowMs - ms) / MS_PER_MONTH));
}

/** Quantity-weighted mean hold, in months; null when nothing is dated. */
export function averageHoldMonths(
  lines: readonly PortfolioLine[],
  nowMs: number,
): number | null {
  let units = 0;
  let weighted = 0;
  for (const line of lines) {
    const months = holdMonths(line.acquiredAt, nowMs);
    if (months == null || line.quantity <= 0) continue;
    units += line.quantity;
    weighted += months * line.quantity;
  }
  if (units === 0) return null;
  return weighted / units;
}

/**
 * Median hold across dated holdings, in months; null when nothing is dated.
 * Per holding rather than per unit — the median answers "how long does a
 * typical product sit here", which a 40-copy lot should not dominate.
 */
export function medianHoldMonths(
  lines: readonly PortfolioLine[],
  nowMs: number,
): number | null {
  const months = lines
    .map((line) => holdMonths(line.acquiredAt, nowMs))
    .filter((m): m is number => m != null)
    .sort((a, b) => a - b);
  if (months.length === 0) return null;
  const mid = Math.floor(months.length / 2);
  return months.length % 2 === 1 ? months[mid]! : (months[mid - 1]! + months[mid]!) / 2;
}

export type HeldLongestEntry = {
  line: PortfolioLine;
  months: number;
  /** Growth since the holding was added, 0–100+ percent; null without a cost basis. */
  growthPct: number | null;
};

/**
 * Longest-held products first. Undated holdings are omitted rather than sorted
 * to the bottom — the module is a ranking of hold time, and a row with no hold
 * time has no place in it.
 */
export function heldLongest(
  lines: readonly PortfolioLine[],
  limit: number,
  nowMs: number,
): HeldLongestEntry[] {
  const dated: HeldLongestEntry[] = [];
  for (const line of lines) {
    const months = holdMonths(line.acquiredAt, nowMs);
    if (months == null) continue;
    dated.push({ line, months, growthPct: holdingGrowthPct(line) });
  }
  return dated.sort((a, b) => b.months - a.months).slice(0, limit);
}

// ---------------------------------------------------------------------------
// MSRP premium
// ---------------------------------------------------------------------------

export type SealedMsrpPremium = {
  /** Sealed holdings considered. */
  count: number;
  /** Of those, how many have a known MSRP. */
  withMsrpCount: number;
  /** Of those with an MSRP, how many are worth more than it. */
  aboveMsrpCount: number;
  /** Of those with an MSRP, how many use a product-type estimate. */
  estimatedMsrpCount: number;
};

/**
 * Premium-over-MSRP counts, or **null when no holding has an MSRP** — in which
 * case the footer row simply does not render.
 *
 * `retail_price_cents` is partial (hand-entered + overrides + curated
 * product-type defaults, 20261120000000), so this can be null for a collection. That is why
 * it returns null rather than a zero-filled shape a caller might render as
 * "0 of 12 above MSRP", which reads as a finding rather than as no data.
 */
export function sealedMsrpPremium(
  lines: readonly PortfolioLine[],
  metaByCardId: ReadonlyMap<string, SealedMetaLike>,
): SealedMsrpPremium | null {
  let withMsrpCount = 0;
  let aboveMsrpCount = 0;
  let estimatedMsrpCount = 0;
  for (const line of lines) {
    const meta = metaFor(line, metaByCardId);
    const msrp = meta?.retailPriceCents ?? null;
    if (msrp == null || msrp <= 0) continue;
    withMsrpCount += 1;
    if (msrpDisplay(meta?.retailPriceSource).isEstimate) estimatedMsrpCount += 1;
    if (line.unitValueCents != null && line.unitValueCents > msrp) aboveMsrpCount += 1;
  }
  if (withMsrpCount === 0) return null;
  return { count: lines.length, withMsrpCount, aboveMsrpCount, estimatedMsrpCount };
}

/** The sealed panel's footer line, disclosing how many MSRPs are estimates. */
export function sealedMsrpPremiumNote(premium: SealedMsrpPremium): string {
  const { aboveMsrpCount, withMsrpCount, estimatedMsrpCount } = premium;
  const base = `${aboveMsrpCount} of ${withMsrpCount} priced products are above MSRP.`;
  if (estimatedMsrpCount === 0) return base;
  const who = estimatedMsrpCount === withMsrpCount ? "All" : String(estimatedMsrpCount);
  const verb = who === "1" ? "uses" : "use";
  return `${base} ${who} ${verb} a typical MSRP for the product type.`;
}

// ---------------------------------------------------------------------------
// Per-row comps basis
// ---------------------------------------------------------------------------

export type SealedCompsBasis = {
  /** Short label printed on the row. */
  label: string;
  /** Longer explanation for the row's title attribute. */
  title: string;
  /** False when nothing sold-shaped backs the number at all. */
  hasComps: boolean;
  /** True when the figure is an ASKING price, not a sale. */
  isAsking: boolean;
};

/**
 * What actually backs a sealed holding's price, stated per row.
 *
 * Two rules from the handoff, both non-negotiable:
 *
 * 1. **Zero-comp products must say so** rather than showing a confident number.
 * 2. **Never silently substitute an asking price for a sold price.** A
 *    `browse_estimate` is the median asking price of live listings; presenting
 *    it as a comp would overstate every thin sealed market on the page.
 *
 * Sealed sold-comp coverage is young — sealed only entered the sold queue on
 * 2026-07-25, at a priority below the hot-mover and newest-set bands — so the
 * thin and asking-only cases are the common ones for now. Copy is written for
 * that, not for a world where real solds are typical.
 */
export function sealedCompsBasis(line: PortfolioLine): SealedCompsBasis {
  const trust = line.soldTrust;
  // sampleSize NULL means the source publishes no count, NOT that there are no
  // comps — only an explicit 0 is a verified-empty placeholder.
  if (trust == null || (trust.sampleSize != null && trust.sampleSize <= 0)) {
    // No eBay comp is NOT the same as no price: a TCGplayer market price is
    // TCGplayer's own sales average, so the row says which of the two it is.
    const tcgMarket = tcgMarketBackedBasis(line.tcgBasis) && line.tcgUnitCents != null;
    return {
      label: tcgMarket ? "no eBay solds yet" : "asking prices only",
      title: tcgMarket
        ? "No eBay sales recorded for this product yet — it is valued from the TCGplayer market price, TCGplayer's own average of recent sales there, not from an eBay sold comp."
        : "No eBay sales recorded, and TCGplayer has no market price for it either — the value shown is a listing (asking) price, not a sale.",
      hasComps: false,
      isAsking: !tcgMarket,
    };
  }
  if (trust.source === "browse_estimate") {
    return {
      label: "asking prices only",
      title:
        "Priced from the median ASKING price of live eBay listings, not from sales. Sellers ask more than buyers pay.",
      hasComps: false,
      isAsking: true,
    };
  }

  const n = trust.sampleSize;
  if (n == null) {
    // Unreachable for sealed today (PriceCharting is singles-only), but the
    // honest branch exists so a future sealed source cannot silently print a
    // count it never published.
    return {
      label: "sold-derived value",
      title:
        "Priced from a third-party sold-derived aggregate. The source publishes no sale count, so how much evidence sits behind it is unknown.",
      hasComps: true,
      isAsking: false,
    };
  }
  const plural = `${n} sold ${n === 1 ? "comp" : "comps"}`;
  if (trust.source === "observed" && (trust.confidence ?? 0) >= 0.9) {
    return {
      label: `${n} real ${n === 1 ? "sold" : "solds"}`,
      title: "Sales confirmed by watching eBay listing quantities fall.",
      hasComps: true,
      isAsking: false,
    };
  }
  if (n < 3) {
    return {
      label: "thin market",
      title: `${plural} — too few to be confident. Treat the price as indicative.`,
      hasComps: true,
      isAsking: false,
    };
  }
  return {
    label: plural,
    title: `Priced from ${plural} over the last 30 days.`,
    hasComps: true,
    isAsking: false,
  };
}

// ---------------------------------------------------------------------------
// Holdings grouping
// ---------------------------------------------------------------------------

/** A tracked catalog product the collector does not own — a ghost row. */
export type SealedGhostRow = {
  id: string;
  name: string;
  category: string | null;
  priceCents: number | null;
  retailPriceCents: number | null;
};

export type SealedHoldingsGroup = {
  key: string;
  name: string;
  /** Owned holdings in this line, richest first. */
  lines: PortfolioLine[];
  /** Ghost rows in this line; always empty under `owned`. */
  ghosts: SealedGhostRow[];
  /** Value of the owned holdings. Ghost rows contribute nothing — they are not owned. */
  totalCents: number;
  /** Summed 24h move across owned holdings; null when none has a recorded move. */
  deltaCents: number | null;
  /** "7 products · 2 not owned" — re-counted under the current ownership mode. */
  meta: string;
};

function pluralProducts(n: number): string {
  return `${n} ${n === 1 ? "product" : "products"}`;
}

/**
 * Sealed holdings grouped by product line.
 *
 * **Every count follows `ownership`** — the handoff is explicit that group
 * metas and the table footer re-count when the toggle flips, and a meta that
 * kept counting ghost rows under OWNED would be the toggle silently lying.
 * Under `owned`, ghost rows are dropped entirely rather than hidden per-row, so
 * a line with only unowned products does not render as an empty group.
 */
export function groupSealedHoldings(
  lines: readonly PortfolioLine[],
  metaByCardId: ReadonlyMap<string, SealedMetaLike>,
  ghostRows: readonly SealedGhostRow[],
  ownership: OwnershipMode,
): SealedHoldingsGroup[] {
  const groups = new Map<string, SealedHoldingsGroup>();

  const ensure = (category: string | null): SealedHoldingsGroup => {
    const key = sealedCategoryKey(category);
    const existing = groups.get(key);
    if (existing) return existing;
    const created: SealedHoldingsGroup = {
      key,
      name: sealedCategoryLabel(category),
      lines: [],
      ghosts: [],
      totalCents: 0,
      deltaCents: null,
      meta: "",
    };
    groups.set(key, created);
    return created;
  };

  for (const line of lines) {
    const group = ensure(metaFor(line, metaByCardId)?.category ?? null);
    group.lines.push(line);
    group.totalCents += line.lineTotalCents;
    if (line.deltaCents != null) {
      group.deltaCents = (group.deltaCents ?? 0) + line.deltaCents * line.quantity;
    }
  }

  if (ownership === "all") {
    const ownedIds = new Set(lines.map((line) => line.cardId));
    for (const ghost of ghostRows) {
      if (ownedIds.has(ghost.id)) continue;
      ensure(ghost.category).ghosts.push(ghost);
    }
  }

  for (const group of groups.values()) {
    group.lines.sort((a, b) => b.lineTotalCents - a.lineTotalCents);
    group.ghosts.sort((a, b) => (b.priceCents ?? 0) - (a.priceCents ?? 0));
    const owned = group.lines.length;
    group.meta =
      group.ghosts.length > 0
        ? `${pluralProducts(owned)} · ${group.ghosts.length} not owned`
        : pluralProducts(owned);
  }

  // Richest line first; a line that is all ghost rows has no value and sorts
  // last, alphabetically among its peers so the order is stable.
  return Array.from(groups.values()).sort(
    (a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name),
  );
}

/** "Showing 11 of 4,412 tracked products" / "Showing 11 of 24 products". */
export function sealedFooterCount(
  shown: number,
  total: number,
  ownership: OwnershipMode,
): string {
  const noun = ownership === "all" ? "tracked products" : "products";
  return `Showing ${shown.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} ${noun}`;
}
