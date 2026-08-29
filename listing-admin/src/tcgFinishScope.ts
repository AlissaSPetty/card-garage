/**
 * TCGplayer is the source of truth for which finishes exist per card.
 * Align with `supabase/functions/_shared/listing/tcg_finish_scope.ts`.
 */

import { tcgPrimaryBasis, type TcgPriceBasis } from "./tcgPriceBasis";

export type TcgFinish = "Normal" | "Holo" | "Reverse Holo";

const ORDER: readonly TcgFinish[] = ["Normal", "Holo", "Reverse Holo"];

function parseTcgFinishPrices(v: unknown): {
  market_cents: number | null;
  low_cents: number | null;
  high_cents: number | null;
  direct_cents: number | null;
} | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const n = (k: string) => {
    const x = o[k];
    return typeof x === "number" && Number.isFinite(x) ? x : null;
  };
  return {
    market_cents: n("market_cents"),
    low_cents: n("low_cents"),
    high_cents: n("high_cents"),
    direct_cents: n("direct_cents"),
  };
}

const TRY_KEYS: Record<TcgFinish, string[]> = {
  Normal: ["Normal", "normal"],
  Holo: ["Holofoil", "Holo", "holofoil"],
  "Reverse Holo": ["Reverse Holofoil", "Reverse Holo", "reverse holofoil"],
};

function finishHasTcgPrice(
  raw: Record<string, unknown> | null,
  finish: TcgFinish,
): boolean {
  for (const key of TRY_KEYS[finish]) {
    const d = parseTcgFinishPrices(raw?.[key]);
    if (
      d &&
      (d.market_cents != null ||
        d.low_cents != null ||
        d.high_cents != null ||
        d.direct_cents != null)
    ) {
      return true;
    }
  }
  return false;
}

/** Same primary as catalog UI: market → low → direct. */
function tcgPrimaryCentsFromDetail(
  d: NonNullable<ReturnType<typeof parseTcgFinishPrices>>,
): number | null {
  return d.market_cents ?? d.low_cents ?? d.direct_cents ?? null;
}

function tcgDetailForFinish(
  raw: Record<string, unknown> | null,
  finish: TcgFinish,
): ReturnType<typeof parseTcgFinishPrices> | null {
  for (const key of TRY_KEYS[finish]) {
    const d = parseTcgFinishPrices(raw?.[key]);
    if (
      d &&
      (d.market_cents != null ||
        d.low_cents != null ||
        d.high_cents != null ||
        d.direct_cents != null)
    ) {
      return d;
    }
  }
  return null;
}

export function primaryPriceCentsForFinish(
  card: {
    tcgplayer_prices_by_finish?: Record<string, unknown> | null;
    tcgplayer_price_cents?: number | null;
  },
  finish: TcgFinish,
): number | null {
  const raw = card.tcgplayer_prices_by_finish ?? null;
  if (finish === "Normal") {
    const d = tcgDetailForFinish(raw, "Normal");
    const fromDetail = d ? tcgPrimaryCentsFromDetail(d) : null;
    if (fromDetail != null) return fromDetail;
    if (
      card.tcgplayer_price_cents != null &&
      Number.isFinite(Number(card.tcgplayer_price_cents))
    ) {
      return Math.round(Number(card.tcgplayer_price_cents));
    }
    return null;
  }
  const d = tcgDetailForFinish(raw, finish);
  return d ? tcgPrimaryCentsFromDetail(d) : null;
}

/**
 * Where a displayed TCGplayer price CAME FROM, for the honesty layer.
 *
 * `market` \| `low` \| `direct` are `tcgPriceBasis.ts`'s per-finish bases.
 * `legacy` is the card-level scalar `tcgplayer_price_cents`, whose upstream
 * chain (`marketPrice ?? lowPriceWithShipping ?? lowPrice ?? directLowPrice`,
 * see `tcgcsv_product.tcgplayerPriceCentsFrom`) is NOT recorded in the column —
 * so the basis is genuinely unknown, not asking-by-default.
 */
export type TcgValueBasis = TcgPriceBasis | "legacy";

/**
 * The basis of the number `primaryPriceCentsForFinish()` would return for the
 * same card+finish. MUST mirror that function branch for branch — a test pins
 * "basis is non-null exactly when a price is non-null".
 *
 * This is a NEW, separate helper: it does not touch `tcgplayerActiveFinishes()`
 * and so is outside the finish tri-sync (invariant #4).
 */
export function tcgPrimaryBasisForFinish(
  card: {
    tcgplayer_prices_by_finish?: Record<string, unknown> | null;
    tcgplayer_price_cents?: number | null;
  },
  finish: TcgFinish,
): TcgValueBasis | null {
  const raw = card.tcgplayer_prices_by_finish ?? null;
  const basis = tcgPrimaryBasis(tcgDetailForFinish(raw, finish));
  if (basis != null) return basis;
  // Same Normal-only legacy fallback primaryPriceCentsForFinish() takes.
  if (finish === "Normal" && hasLegacyPrice(card)) return "legacy";
  return null;
}

/**
 * Basis of the CARD-LEVEL price (`tcgplayer_price_cents`) — the number sealed
 * product and the graded raw floor are valued from.
 *
 * The stored scalar does not record which tcgcsv field it took, but the
 * by-finish JSON is built from the SAME `/prices` rows (sealed products get one
 * entry, keyed by their subtype or "Normal" when blank), so when it carries a
 * market price we know TCGplayer published one for the product and the scalar's
 * `marketPrice`-first chain took it. Only when no entry has a market price is
 * the scalar an asking figure. With no usable JSON at all the basis is
 * `legacy` — unknown, which is deliberately NOT the same as asking.
 */
export function tcgCardLevelPriceBasis(card: {
  tcgplayer_prices_by_finish?: Record<string, unknown> | null;
  tcgplayer_price_cents?: number | null;
}): TcgValueBasis | null {
  const raw = card.tcgplayer_prices_by_finish ?? null;
  if (raw) {
    let sawLow = false;
    let sawDirect = false;
    for (const value of Object.values(raw)) {
      const d = parseTcgFinishPrices(value);
      if (!d) continue;
      if (d.market_cents != null) return "market";
      if (d.low_cents != null) sawLow = true;
      if (d.direct_cents != null) sawDirect = true;
    }
    if (sawLow) return "low";
    if (sawDirect) return "direct";
  }
  return hasLegacyPrice(card) ? "legacy" : null;
}

function hasLegacyPrice(card: { tcgplayer_price_cents?: number | null }): boolean {
  return (
    card.tcgplayer_price_cents != null &&
    Number.isFinite(Number(card.tcgplayer_price_cents))
  );
}

function dropNormalWhenSamePriceAsHolo(finishes: TcgFinish[], card: {
  tcgplayer_prices_by_finish?: Record<string, unknown> | null;
  tcgplayer_price_cents?: number | null;
}): TcgFinish[] {
  if (!finishes.includes("Normal") || !finishes.includes("Holo")) return finishes;
  const n = primaryPriceCentsForFinish(card, "Normal");
  const h = primaryPriceCentsForFinish(card, "Holo");
  if (n == null || h == null || n !== h) return finishes;
  return finishes.filter((f) => f !== "Normal");
}

export function tcgplayerActiveFinishes(card: {
  tcgplayer_prices_by_finish?: Record<string, unknown> | null;
  tcgplayer_price_cents?: number | null;
}): TcgFinish[] {
  const raw = card.tcgplayer_prices_by_finish ?? null;
  // 0 is not a real price signal — mirror SQL's `coalesce(v_legacy, 0) != 0`
  // (invariant #4) and the parseUsdToCents >0 convention.
  const legacyNormal =
    card.tcgplayer_price_cents != null &&
    Number.isFinite(Number(card.tcgplayer_price_cents)) &&
    Number(card.tcgplayer_price_cents) !== 0;
  const out: TcgFinish[] = [];
  for (const f of ORDER) {
    if (f === "Normal") {
      if (finishHasTcgPrice(raw, "Normal") || legacyNormal) out.push("Normal");
      continue;
    }
    if (finishHasTcgPrice(raw, f)) out.push(f);
  }
  return dropNormalWhenSamePriceAsHolo(out, card);
}

/**
 * Finishes for the collection quick-add stepper UI — the card's active
 * TCGplayer finishes, but NEVER empty: a card TCGplayer has no priced finish
 * for (no Normal/Holo/Reverse Holo) falls back to `["Normal"]` so every card
 * still offers a variant to add to a collection, rather than rendering a
 * stepper with no variant / no stepper at all.
 *
 * Deliberately separate from the tri-synced `tcgplayerActiveFinishes()`
 * (invariant #4), which drives price/sold-comp/BIN scope and must stay able to
 * return `[]`. Use this ONLY for collection-stepper rendering.
 */
export function collectionStepperFinishes(card: {
  tcgplayer_prices_by_finish?: Record<string, unknown> | null;
  tcgplayer_price_cents?: number | null;
}): TcgFinish[] {
  const finishes = tcgplayerActiveFinishes(card);
  return finishes.length > 0 ? finishes : ["Normal"];
}
