/**
 * PokemonPriceTracker sold-price source (paid tier since 2026-07-09).
 *
 * GET /api/v2/cards?tcgPlayerId=<id>&includeEbay=true — 2 credits per call
 * (1 base + 1 eBay). Joins on pokemon_card_images.tcgplayer_product_id.
 * Budget-gated by consume_ppt_call().
 *
 * Reliability rule: the ungraded extractor only accepts an unambiguous
 * ungraded/raw eBay sold price. Unknown response shapes are REFUSED
 * (kind: "unavailable") and the raw payload is logged for inspection — never
 * guessed values.
 *
 * Graded extraction (2026-07-09, paid tier): the same 2-credit response also
 * embeds per-grade sold aggregates (ebay.salesByGrade.psa10 etc., incl.
 * smartMarketPrice) and per-grade daily history buckets
 * (ebay.priceHistory.psa10) — zero incremental credit cost.
 * extractPptGradedSold() parses them fully independently of the ungraded
 * path: the live probe (2026-07-09) showed priceHistory can carry graded keys
 * while lacking `ungraded` entirely, and vice versa, so neither extractor may
 * depend on the other. Graded data is supplemental — a graded parse failure
 * never degrades an ungraded result.
 */
import { MAX_PLAUSIBLE_PRICE_USD } from "./plausibility.ts";

export type PptSoldResult =
  | {
    kind: "data";
    averageCents: number;
    sampleSize: number;
    minCents: number | null;
    maxCents: number | null;
    mostRecentSoldCents: number | null;
    mostRecentSoldEndAt: string | null;
    priceHistory: PptPriceHistoryDay[];
  }
  | { kind: "empty" }
  | { kind: "unavailable"; reason: string };

export type PptPriceHistoryDay = {
  dateIso: string;
  averageCents: number;
  sampleSize: number;
};

/** One grade's sold aggregate from ebay.salesByGrade + its daily history. */
export type PptGradedGrade = {
  /** "PSA" | "CGC" | "BGS" | "SGC" (uppercased from the grade key). */
  company: string;
  /** "10", "8.5" — string; half grades come from underscore keys (cgc8_5). */
  grade: string;
  /** Sales in the response window (salesByGrade count; >= 1 required). */
  count: number;
  averageCents: number;
  medianCents: number | null;
  minCents: number | null;
  maxCents: number | null;
  /** smartMarketPrice.price — PPT's filtered/weighted market estimate. */
  smartPriceCents: number | null;
  /** smartMarketPrice.confidence pass-through ("high" | "low" | ...). */
  smartConfidence: string | null;
  /** marketTrend pass-through ("up" | "down" | ...). */
  marketTrend: string | null;
  /** priceHistory[gradeKey] daily buckets, date-ascending, 400-day cap. */
  history: PptPriceHistoryDay[];
};

export type PptGradedResult =
  | { kind: "data"; grades: PptGradedGrade[] }
  | { kind: "empty" };

/** Combined result of one PPT card fetch: ungraded sold + graded sold. */
export type PptFetchResult = {
  sold: PptSoldResult;
  /** Null only when no card/ebay section was found (envelope-level failure). */
  graded: PptGradedResult | null;
};

const PPT_BASE = "https://www.pokemonpricetracker.com/api/v2";

export function pptApiKey(): string | null {
  const g = globalThis as {
    Deno?: { env: { get: (k: string) => string | undefined } };
  };
  const key = g.Deno?.env.get("POKEMONPRICETRACKER_API_KEY")?.trim();
  return key || null;
}

/** Default negative-cache TTL: cards PPT doesn't know are usually never added. */
export const PPT_MISS_TTL_DAYS = 7;
/**
 * Shorter TTL for cards in the newest-released sets: PPT typically adds a new
 * set within days of release, so the 7-day cache holds closed exactly while
 * the answer is flipping to yes (2026-07-17, ME05: Pitch Black launch).
 */
export const PPT_MISS_TTL_DAYS_NEWEST_SET = 2;

/**
 * True when a cached PPT lookup miss is still fresh enough to skip the card
 * (each lookup burns 2 credits). Pure — callers supply newest-set membership
 * (newest_release_card_sets) and the clock.
 */
export function pptMissCacheFresh(
  lastMissAtIso: string | null,
  isNewestReleaseSet: boolean,
  nowMs: number,
): boolean {
  if (!lastMissAtIso) return false;
  const missedAt = new Date(lastMissAtIso).getTime();
  if (!Number.isFinite(missedAt)) return false;
  const ttlDays = isNewestReleaseSet ? PPT_MISS_TTL_DAYS_NEWEST_SET : PPT_MISS_TTL_DAYS;
  return missedAt > nowMs - ttlDays * 24 * 60 * 60 * 1000;
}

/**
 * PPT negative-cache check across BOTH cached outcomes on a
 * ppt_lookup_misses row (data-audit PR 6, 2026-10-08):
 *   - last_miss_at  — the card is not in PPT's database at all;
 *   - last_empty_at — PPT knows the card but has no ungraded sold data AND no
 *                     graded data either (see pptEmptyIsCacheable).
 * Same TTL for both (7 d, 2 d for newest-release sets): an empty flips to data
 * no faster than a miss does — measured 2026-10-08 on the closest observable
 * population (PPT returned graded data but no ungraded comp), 2 of 3,818
 * cards gained a PPT ungraded comp within 7 days (0 of 120 on the
 * PriceCharting-mapped cards re-polled ~daily). Pure.
 */
export function pptLookupCacheFresh(
  row: { last_miss_at?: string | null; last_empty_at?: string | null } | null,
  isNewestReleaseSet: boolean,
  nowMs: number,
): boolean {
  if (!row) return false;
  return (
    pptMissCacheFresh(row.last_miss_at ?? null, isNewestReleaseSet, nowMs) ||
    pptMissCacheFresh(row.last_empty_at ?? null, isNewestReleaseSet, nowMs)
  );
}

/**
 * True when a PPT response is a cacheable "empty": no ungraded sold data AND
 * no graded data. A graded-only card (ungraded empty, graded data) must NOT be
 * cached — the lookup is how its graded prices refresh. Pure.
 */
export function pptEmptyIsCacheable(
  sold: PptSoldResult,
  graded: PptGradedResult | null | undefined,
): boolean {
  return sold.kind === "empty" && graded?.kind !== "data";
}

function dollarsToCents(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  if (!Number.isFinite(n) || n <= 0 || n > MAX_PLAUSIBLE_PRICE_USD) return null;
  return Math.round(n * 100);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** Keys that plausibly hold the ungraded/raw price block or value.
 * Confirmed live 2026-06-10: ebay.salesByGrade.ungraded. */
const UNGRADED_KEYS = ["ungraded", "raw", "Ungraded", "Raw", "loose", "base"];
/** Keys that plausibly hold an average price inside a grade block.
 * Confirmed live: averagePrice (dollars). */
const AVG_KEYS = ["averagePrice", "avg", "average", "avgPrice", "price", "value"];
const COUNT_KEYS = ["count", "sales", "salesCount", "numSales", "volume", "sampleSize"];
const MIN_KEYS = ["minPrice", "min"];
const MAX_KEYS = ["maxPrice", "max"];
const RECENT_PRICE_KEYS = ["lastSoldPrice", "latestSalePrice", "mostRecentPrice", "lastSale"];
const RECENT_DATE_KEYS = ["lastSoldDate", "latestSaleDate", "mostRecentDate", "lastSaleDate"];

function pickNumber(block: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    if (k in block) {
      const cents = dollarsToCents(block[k]);
      if (cents != null) return cents;
    }
  }
  return null;
}

function pickCount(block: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    if (k in block) {
      const n = Number(block[k]);
      if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    }
  }
  return null;
}

function pickDateIso(block: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const raw = block[k];
    if (typeof raw === "string") {
      const d = new Date(raw);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  }
  return null;
}

/**
 * Most recent ungraded sale from ebay.priceHistory.ungraded daily buckets
 * (confirmed live shape: { "2026-06-08": { average: 2100, count: 2 } }).
 */
function mostRecentFromPriceHistory(
  ebay: Record<string, unknown>,
): { cents: number | null; dateIso: string | null } {
  const history = asRecord(ebay.priceHistory);
  const ungradedDays = history ? asRecord(history.ungraded) : null;
  if (!ungradedDays) return { cents: null, dateIso: null };
  const dates = Object.keys(ungradedDays)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  for (let i = dates.length - 1; i >= 0; i--) {
    const day = asRecord(ungradedDays[dates[i]]);
    const cents = day ? pickNumber(day, AVG_KEYS) : null;
    if (cents != null) {
      return { cents, dateIso: `${dates[i]}T00:00:00.000Z` };
    }
  }
  return { cents: null, dateIso: null };
}

/**
 * All valid daily sold buckets from ebay.priceHistory[key], date-ascending.
 * key is "ungraded" for the raw series or a grade key (psa10, cgc8_5) for the
 * graded series — the bucket shape is identical. Skips individual malformed
 * days rather than discarding the whole call. Capped defensively against a
 * pathological payload.
 */
function daysFromPriceHistoryKey(
  ebay: Record<string, unknown>,
  key: string,
): PptPriceHistoryDay[] {
  const history = asRecord(ebay.priceHistory);
  const keyDays = history ? asRecord(history[key]) : null;
  if (!keyDays) return [];
  const dates = Object.keys(keyDays)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  const out: PptPriceHistoryDay[] = [];
  for (const d of dates) {
    const day = asRecord(keyDays[d]);
    if (!day) continue;
    const cents = pickNumber(day, AVG_KEYS);
    if (cents == null) continue;
    const count = pickCount(day, COUNT_KEYS);
    out.push({
      dateIso: `${d}T00:00:00.000Z`,
      averageCents: cents,
      sampleSize: count && count > 0 ? count : 1,
    });
    if (out.length >= 400) break;
  }
  return out;
}

/**
 * Extract the ungraded/raw eBay sold aggregate from a card payload.
 * Pure + exported for Jest. Returns "unavailable" rather than guessing.
 */
export function extractPptUngradedSold(cardPayload: unknown): PptSoldResult {
  const card = asRecord(cardPayload);
  if (!card) return { kind: "unavailable", reason: "ppt_card_not_object" };

  const ebay = asRecord(card.ebay) ?? asRecord(card.ebayData) ?? asRecord(card.ebaySales);
  if (!ebay) return { kind: "unavailable", reason: "ppt_no_ebay_section" };

  // Confirmed live shape hosts grade blocks under salesByGrade; older/other
  // shapes may nest under prices/grades or directly on the ebay object.
  const gradeHost = asRecord(ebay.salesByGrade) ??
    asRecord(ebay.prices) ??
    asRecord(ebay.grades) ??
    ebay;

  for (const key of UNGRADED_KEYS) {
    if (!(key in gradeHost)) continue;
    const block = asRecord(gradeHost[key]);
    if (block) {
      const avgCents = pickNumber(block, AVG_KEYS);
      if (avgCents == null) {
        return { kind: "unavailable", reason: `ppt_ungraded_block_no_avg:${key}` };
      }
      const count = pickCount(block, COUNT_KEYS);
      const recent = mostRecentFromPriceHistory(ebay);
      return {
        kind: "data",
        averageCents: avgCents,
        // Sample size unknown when the API omits a count; 1 = "at least one sale".
        sampleSize: count && count > 0 ? count : 1,
        minCents: pickNumber(block, MIN_KEYS),
        maxCents: pickNumber(block, MAX_KEYS),
        mostRecentSoldCents: recent.cents ?? pickNumber(block, RECENT_PRICE_KEYS),
        mostRecentSoldEndAt: recent.dateIso ?? pickDateIso(block, RECENT_DATE_KEYS),
        priceHistory: daysFromPriceHistoryKey(ebay, "ungraded"),
      };
    }
    // Ungraded value directly as a number (e.g. { ungraded: 12.5 }).
    const direct = dollarsToCents(gradeHost[key]);
    if (direct != null) {
      return {
        kind: "data",
        averageCents: direct,
        sampleSize: 1,
        minCents: null,
        maxCents: null,
        mostRecentSoldCents: null,
        mostRecentSoldEndAt: null,
        // No grade block for this shape, so no priceHistory is available.
        priceHistory: [],
      };
    }
  }

  // Grade blocks present (psa10 etc.) but no ungraded data → genuinely no
  // raw-card sold signal.
  const hasGradeBlocks = Object.keys(gradeHost).some((k) => /^(psa|cgc|bgs|sgc)/i.test(k));
  if (hasGradeBlocks) return { kind: "empty" };

  return { kind: "unavailable", reason: "ppt_unrecognized_ebay_shape" };
}

/**
 * Parse a salesByGrade/priceHistory grade key into company + grade.
 * psa10 → {company:"PSA", grade:"10"}; cgc8_5 → {company:"CGC", grade:"8.5"};
 * bgs9 → {company:"BGS", grade:"9"}. Returns null for "ungraded"/"raw"/junk.
 * Pure + exported for Jest. Emits uppercase company + string grade.
 */
export function parseGradeKey(
  key: string,
): { company: string; grade: string } | null {
  const m = /^(psa|cgc|bgs|sgc)(\d{1,2})(?:_(\d))?$/i.exec(key.trim());
  if (!m) return null;
  const grade = m[3] ? `${m[2]}.${m[3]}` : m[2];
  const numeric = Number.parseFloat(grade);
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 10) return null;
  return { company: m[1].toUpperCase(), grade };
}

/**
 * Extract per-grade eBay sold aggregates + daily history from a card payload.
 * Pure + exported for Jest. Fully independent of extractPptUngradedSold —
 * neither may regress the other (see module docblock). Malformed grade blocks
 * are skipped individually; graded-looking keys that all fail to parse log
 * [ppt_graded_unrecognized_shape] and return "empty" — graded is supplemental
 * and must never turn a good ungraded result into an error.
 */
export function extractPptGradedSold(cardPayload: unknown): PptGradedResult {
  const card = asRecord(cardPayload);
  if (!card) return { kind: "empty" };

  const ebay = asRecord(card.ebay) ?? asRecord(card.ebayData) ?? asRecord(card.ebaySales);
  if (!ebay) return { kind: "empty" };

  // Same host resolution as the ungraded extractor (confirmed live:
  // salesByGrade; defensive fallbacks for older/other shapes).
  const gradeHost = asRecord(ebay.salesByGrade) ??
    asRecord(ebay.prices) ??
    asRecord(ebay.grades) ??
    ebay;

  const grades: PptGradedGrade[] = [];
  let sawGradedKey = false;
  for (const key of Object.keys(gradeHost)) {
    const parsed = parseGradeKey(key);
    if (!parsed) continue;
    sawGradedKey = true;
    const block = asRecord(gradeHost[key]);
    if (!block) continue;
    const avgCents = pickNumber(block, AVG_KEYS);
    const count = pickCount(block, COUNT_KEYS);
    // count >= 1 and a parseable average are required — a grade block PPT
    // tracks but has zero sales for carries no price signal.
    if (avgCents == null || count == null || count < 1) continue;
    const smart = asRecord(block.smartMarketPrice);
    const smartPriceCents = smart ? dollarsToCents(smart.price) : null;
    const smartConfidence = smart && typeof smart.confidence === "string"
      ? smart.confidence
      : null;
    grades.push({
      company: parsed.company,
      grade: parsed.grade,
      count,
      averageCents: avgCents,
      medianCents: pickNumber(block, ["medianPrice", "median"]),
      minCents: pickNumber(block, MIN_KEYS),
      maxCents: pickNumber(block, MAX_KEYS),
      smartPriceCents,
      smartConfidence,
      marketTrend: typeof block.marketTrend === "string" ? block.marketTrend : null,
      history: daysFromPriceHistoryKey(ebay, key),
    });
  }

  if (grades.length === 0) {
    if (sawGradedKey) {
      // Grade-looking keys exist but nothing parsed — log the shape so the
      // extractor can be extended against reality (mirrors
      // [ppt_unrecognized_shape] on the ungraded path).
      console.log("[ppt_graded_unrecognized_shape]", JSON.stringify({
        sample: JSON.stringify(gradeHost).slice(0, 800),
      }));
    }
    return { kind: "empty" };
  }
  return { kind: "data", grades };
}

/** Locate the card object inside the API envelope ({ data: [...] } etc.). */
export function firstCardFromPptResponse(body: unknown): unknown {
  const root = asRecord(body);
  if (!root) return null;
  const data = root.data ?? root.cards ?? root.results;
  if (Array.isArray(data)) return data[0] ?? null;
  if (asRecord(data)) return data;
  // Single-card responses may be the card itself.
  if ("tcgPlayerId" in root || "name" in root) return root;
  return null;
}

/**
 * Fetch the eBay sold data (ungraded aggregate + graded per-grade aggregates)
 * for a TCGplayer product ID in one 2-credit call.
 * Caller is responsible for budget gating (consume_ppt_call) BEFORE calling.
 */
export async function fetchPptSoldByTcgplayerId(
  apiKey: string,
  tcgplayerProductId: number | string,
): Promise<PptFetchResult> {
  // days=90 balances recency against sample size for the sold aggregates.
  const url = `${PPT_BASE}/cards?tcgPlayerId=${encodeURIComponent(String(tcgplayerProductId))}&includeEbay=true&days=90`;

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  } catch (e) {
    return {
      sold: { kind: "unavailable", reason: `ppt_fetch_error:${(e as Error).message.slice(0, 80)}` },
      graded: null,
    };
  }

  const text = await res.text();
  if (!res.ok) {
    // 429 / limit responses are unavailable (retry later), not empties.
    return {
      sold: { kind: "unavailable", reason: `ppt_http_${res.status}:${text.slice(0, 80)}` },
      graded: null,
    };
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return {
      sold: { kind: "unavailable", reason: `ppt_non_json:${text.slice(0, 80)}` },
      graded: null,
    };
  }

  const card = firstCardFromPptResponse(body);
  if (card == null) {
    return {
      sold: { kind: "unavailable", reason: "ppt_no_card_in_response" },
      graded: null,
    };
  }

  const result = extractPptUngradedSold(card);
  if (result.kind === "unavailable") {
    // Log the shape so the extractor can be extended against reality.
    console.log("[ppt_unrecognized_shape]", JSON.stringify({
      tcgplayerProductId: String(tcgplayerProductId),
      reason: result.reason,
      sample: JSON.stringify(card).slice(0, 800),
    }));
  }
  // Graded extraction is independent: even an ungraded-unavailable card (odd
  // ebay shape) may still carry parseable graded blocks.
  return { sold: result, graded: extractPptGradedSold(card) };
}
