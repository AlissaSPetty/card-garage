/**
 * PokemonPriceTracker sold-price source (free tier).
 *
 * GET /api/v2/cards?tcgPlayerId=<id>&includeEbay=true — 2 credits per call
 * (1 base + 1 eBay). Joins on pokemon_card_images.tcgplayer_product_id.
 * Free tier: 100 credits/day, 60 calls/min; budget-gated by consume_ppt_call().
 *
 * Reliability rule: the extractor only accepts an unambiguous ungraded/raw
 * eBay sold price. Unknown response shapes are REFUSED (kind: "unavailable")
 * and the raw payload is logged for inspection — never guessed values.
 */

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

const PPT_BASE = "https://www.pokemonpricetracker.com/api/v2";

export function pptApiKey(): string | null {
  const g = globalThis as {
    Deno?: { env: { get: (k: string) => string | undefined } };
  };
  const key = g.Deno?.env.get("POKEMONPRICETRACKER_API_KEY")?.trim();
  return key || null;
}

function dollarsToCents(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) return null;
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
 * All valid daily ungraded sold buckets from ebay.priceHistory.ungraded,
 * date-ascending. Skips individual malformed days rather than discarding the
 * whole call. Capped defensively against a pathological payload.
 */
function allDaysFromPriceHistory(
  ebay: Record<string, unknown>,
): PptPriceHistoryDay[] {
  const history = asRecord(ebay.priceHistory);
  const ungradedDays = history ? asRecord(history.ungraded) : null;
  if (!ungradedDays) return [];
  const dates = Object.keys(ungradedDays)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  const out: PptPriceHistoryDay[] = [];
  for (const d of dates) {
    const day = asRecord(ungradedDays[d]);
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
        priceHistory: allDaysFromPriceHistory(ebay),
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
 * Fetch the ungraded eBay sold aggregate for a TCGplayer product ID.
 * Caller is responsible for budget gating (consume_ppt_call) BEFORE calling.
 */
export async function fetchPptSoldByTcgplayerId(
  apiKey: string,
  tcgplayerProductId: number | string,
): Promise<PptSoldResult> {
  // days=90 balances recency against sample size for the sold aggregates.
  const url = `${PPT_BASE}/cards?tcgPlayerId=${encodeURIComponent(String(tcgplayerProductId))}&includeEbay=true&days=90`;

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  } catch (e) {
    return { kind: "unavailable", reason: `ppt_fetch_error:${(e as Error).message.slice(0, 80)}` };
  }

  const text = await res.text();
  if (!res.ok) {
    // 429 / limit responses are unavailable (retry later), not empties.
    return { kind: "unavailable", reason: `ppt_http_${res.status}:${text.slice(0, 80)}` };
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { kind: "unavailable", reason: `ppt_non_json:${text.slice(0, 80)}` };
  }

  const card = firstCardFromPptResponse(body);
  if (card == null) {
    return { kind: "unavailable", reason: "ppt_no_card_in_response" };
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
  return result;
}
