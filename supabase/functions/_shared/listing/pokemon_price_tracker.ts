/**
 * PokemonPriceTracker GRADED sold-price source (graded-only since 2026-11-30).
 *
 * GET /api/v2/cards?tcgPlayerId=<id>&includeEbay=true&days=90 — 2 credits per
 * call (1 base + 1 eBay). Joins on pokemon_card_images.tcgplayer_product_id.
 * Budget-gated by consume_ppt_call().
 *
 * WHY GRADED-ONLY. PPT stopped serving raw/ungraded eBay sales on 2026-10-14:
 * its changelog entry "Improved grading detection for eBay sales data"
 * (2026-10-14T17:05:49Z) says listings that don't clearly specify a grader and
 * grade are no longer included, and its llms.txt says sales cover graded cards
 * only — the former `ungraded` key (in soldListings, salesByGrade and the
 * type=ebay export) was removed in October 2026. Our last PPT ungraded comp
 * snapshot is 2026-10-14 17:01Z. The ungraded extractor that used to live here
 * silently returned "empty" from then on and the sold chain fell through to
 * PriceCharting, so it was removed rather than left dormant: PPT no longer
 * produces a market_sold_comps value at all. What remains is the per-grade
 * data, persisted by refreshPptGradedData() in market_sold_comps_ingest_card.ts
 * to graded_card_sold_summaries / graded_card_sold_comps.
 *
 * Response shape (live probe 2026-07-09): ebay.salesByGrade.psa10 etc. carry
 * per-grade sold aggregates (incl. smartMarketPrice) and ebay.priceHistory.psa10
 * carries per-grade daily buckets.
 *
 * Reliability rule: values are never guessed, and a shape we do not recognise
 * is never cached. A response is classified into exactly one outcome (see
 * fetchPptGradedByTcgplayerId); only the two that PROVE something about the
 * card are cached in ppt_lookup_misses. The "grade host" is
 * ebay.salesByGrade (confirmed live), else ebay.prices / ebay.grades.
 *   - card not in PPT's database                → not_found (cached as a miss)
 *   - grade host present, ZERO grade-looking keys in it (or only explicit
 *     zero-count grade blocks)                  → empty (cached as an empty)
 *   - parseable graded data (from the grade host, or — legacy fallback —
 *     from grade keys sitting directly on ebay) → data (persisted, NOT cached;
 *                                                 the lookup is the refresh)
 *   - no ebay / ebayData / ebaySales section    → unavailable
 *     ppt_no_ebay_section, NOT cached
 *   - ebay present but no grade host, and nothing parseable on ebay itself
 *                                               → unavailable
 *     ppt_no_grade_host, NOT cached
 *   - grade-looking keys, none parseable        → unavailable
 *     ppt_graded_unrecognized_shape, NOT cached
 *   - HTTP error / 429 / non-JSON / fetch error / timeout (10 s, body
 *     included) / body-read error              → unavailable, NOT cached
 * Every unrecognized outcome is logged [ppt_graded_unrecognized_shape] with
 * its reason and the sorted keys of the ebay section and the grade host — a
 * missing or renamed host is exactly the silent vendor change that hid PPT's
 * ungraded removal for six weeks, so it must keep surfacing, never sit behind
 * a 7-day TTL.
 *
 * Before this change a card whose ebay section had no grade keys at all came
 * back as ppt_unrecognized_ebay_shape, which was never cached: ~290 lookups a
 * day re-spent 2 credits each and ppt_lookup_misses.last_empty_at was never
 * set on prod. If those responses carry a grade host they are the cacheable
 * "empty" now; if they lack one they stay uncached (accepted) — the logged
 * keys say which, for the follow-up.
 */
import { MAX_PLAUSIBLE_PRICE_USD } from "./plausibility.ts";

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

/** Why a card payload was not classifiable as data or a cacheable empty. */
export type PptGradedUnrecognizedReason =
  /** The card payload is not an object. */
  | "ppt_card_not_object"
  /** No ebay / ebayData / ebaySales object on the card. */
  | "ppt_no_ebay_section"
  /** ebay has no salesByGrade / prices / grades object and nothing on ebay
   * itself parses as graded data. */
  | "ppt_no_grade_host"
  /** Grade-looking keys exist but none parses into a grade. */
  | "ppt_graded_unrecognized_shape";

/**
 * Result of the pure graded extractor (extractPptGradedSold).
 *   data         — at least one grade parsed (count >= 1 and a usable average).
 *   empty        — a grade host is present and the card has NO graded sales:
 *                  zero grade-looking keys in the host, or only grade blocks
 *                  with an explicit numeric zero count ("tracked, no sales").
 *                  The ONLY cacheable known-card outcome.
 *   unrecognized — anything else (see PptGradedUnrecognizedReason). Carries the
 *                  sorted keys of the ebay section and of the grade host (when
 *                  one exists), capped, plus a truncated sample, for the
 *                  [ppt_graded_unrecognized_shape] log. NEVER cacheable.
 */
export type PptGradedResult =
  | { kind: "data"; grades: PptGradedGrade[] }
  | { kind: "empty" }
  | {
    kind: "unrecognized";
    reason: PptGradedUnrecognizedReason;
    ebayKeys: string[] | null;
    hostKeys: string[] | null;
    sample: string;
  };

/**
 * Outcome of one PPT card fetch. Exactly one; the caller caches only
 * `not_found` (last_miss_at) and `empty` (last_empty_at). `unavailable.reason`
 * is a PptGradedUnrecognizedReason for a shape problem, else ppt_http_<n>:… /
 * ppt_timeout / ppt_aborted / ppt_fetch_error:… / ppt_body_read_error:… /
 * ppt_non_json:….
 */
export type PptGradedFetchResult =
  | { kind: "data"; grades: PptGradedGrade[] }
  | { kind: "empty" }
  | { kind: "not_found" }
  | { kind: "unavailable"; reason: string };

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
 *   - last_empty_at — PPT knows the card but has no graded sales for it (see
 *                     PptGradedResult "empty"). Until 2026-11-30 this also
 *                     required "no ungraded sales"; PPT stopped serving
 *                     ungraded sales on 2026-10-14, so graded is the whole
 *                     answer now.
 * Same TTL for both (7 d, 2 d for newest-release sets): an empty flips to data
 * no faster than a miss does — measured 2026-10-08 on the closest observable
 * population (PPT returned graded data but no ungraded comp), 2 of 3,818
 * cards gained a PPT ungraded comp within 7 days (0 of 120 on the
 * PriceCharting-mapped cards re-polled ~daily). That measurement predates the
 * graded-only change; the TTLs were deliberately kept as they were. Pure.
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

/** Keys that plausibly hold an average price inside a grade block.
 * Confirmed live: averagePrice (dollars). */
const AVG_KEYS = ["averagePrice", "avg", "average", "avgPrice", "price", "value"];
const COUNT_KEYS = ["count", "sales", "salesCount", "numSales", "volume", "sampleSize"];
const MIN_KEYS = ["minPrice", "min"];
const MAX_KEYS = ["maxPrice", "max"];
/**
 * A key that LOOKS like a grade block (psa10, cgc8_5, and also malformed
 * variants such as "PSA 10" or "psa-10" that parseGradeKey() refuses). Wider
 * than parseGradeKey() on purpose: a renamed grade key must surface as an
 * unrecognized shape, never be silently read as "no grade keys" and cached.
 */
const GRADE_LOOKING_KEY = /^(psa|cgc|bgs|sgc)/i;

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

/**
 * All valid daily sold buckets from ebay.priceHistory[key], date-ascending,
 * for one grade key (psa10, cgc8_5). Skips individual malformed days rather
 * than discarding the whole call. Capped defensively against a pathological
 * payload.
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
 * True when a grade block carries an explicit numeric zero sale count — PPT
 * tracks the grade but has no sales for it (e.g. { count: 0, averagePrice: 0 }).
 * Strict on purpose: pickCount() would read `count: null` or `count: ""` as 0
 * (Number(null) === 0), and a nulled count is a shape change, not "no sales".
 */
function explicitZeroCount(block: Record<string, unknown>): boolean {
  let sawZero = false;
  for (const k of COUNT_KEYS) {
    if (!(k in block)) continue;
    const v = block[k];
    if (typeof v !== "number" || !Number.isFinite(v)) return false;
    if (v > 0) return false;
    if (v === 0) sawZero = true;
  }
  return sawZero;
}

/** Max keys reported per object in the unrecognized-shape log. */
const LOGGED_KEYS_CAP = 30;

function loggedKeys(obj: Record<string, unknown>): string[] {
  return Object.keys(obj).sort().slice(0, LOGGED_KEYS_CAP);
}

/**
 * Extract per-grade eBay sold aggregates + daily history from a card payload.
 * Pure + exported for Jest. Malformed grade blocks are skipped individually.
 * When nothing parses, the result says WHY (see PptGradedResult): "empty" only
 * when a grade host is present and holds no graded sales; every other shape is
 * "unrecognized" and never cacheable. Logging is the caller's job.
 */
export function extractPptGradedSold(cardPayload: unknown): PptGradedResult {
  const card = asRecord(cardPayload);
  if (!card) {
    return {
      kind: "unrecognized",
      reason: "ppt_card_not_object",
      ebayKeys: null,
      hostKeys: null,
      sample: String(JSON.stringify(cardPayload)).slice(0, 800),
    };
  }

  const ebay = asRecord(card.ebay) ?? asRecord(card.ebayData) ?? asRecord(card.ebaySales);
  if (!ebay) {
    return {
      kind: "unrecognized",
      reason: "ppt_no_ebay_section",
      ebayKeys: null,
      hostKeys: null,
      sample: JSON.stringify(loggedKeys(card)),
    };
  }

  // Confirmed live: salesByGrade; prices/grades are older/other shapes. When
  // none exists, grade keys sitting directly on ebay are still read (legacy
  // fallback) — but that shape can never produce a cacheable "empty".
  const host = asRecord(ebay.salesByGrade) ??
    asRecord(ebay.prices) ??
    asRecord(ebay.grades);
  const gradeHost = host ?? ebay;

  const grades: PptGradedGrade[] = [];
  // Grade-looking keys that produced no grade, split by whether the block is
  // a recognized "tracked, zero sales" block or genuinely unparseable.
  let unparseable = 0;
  for (const key of Object.keys(gradeHost)) {
    // Every key parseGradeKey() accepts is processed exactly as before; the
    // wider GRADE_LOOKING_KEY only decides whether a key it refuses counts as
    // an unparseable grade block or as an unrelated field (totalSales, ...).
    const parsed = parseGradeKey(key);
    if (!parsed && !GRADE_LOOKING_KEY.test(key.trim())) continue;
    const block = asRecord(gradeHost[key]);
    if (!parsed || !block) {
      unparseable++;
      continue;
    }
    const avgCents = pickNumber(block, AVG_KEYS);
    const count = pickCount(block, COUNT_KEYS);
    // count >= 1 and a parseable average are required — a grade block PPT
    // tracks but has zero sales for carries no price signal.
    if (avgCents == null || count == null || count < 1) {
      if (!explicitZeroCount(block)) unparseable++;
      continue;
    }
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

  if (grades.length > 0) return { kind: "data", grades };

  const unrecognized = (reason: PptGradedUnrecognizedReason): PptGradedResult => ({
    kind: "unrecognized",
    reason,
    ebayKeys: loggedKeys(ebay),
    hostKeys: host ? loggedKeys(host) : null,
    sample: JSON.stringify(gradeHost).slice(0, 800),
  });
  if (unparseable > 0) return unrecognized("ppt_graded_unrecognized_shape");
  // No recognized host: whatever is (or isn't) on ebay itself, "no graded
  // sales" cannot be told apart from "the host moved" — never cacheable.
  if (!host) return unrecognized("ppt_no_grade_host");
  // Host present: zero grade-looking keys, or only zero-count blocks.
  return { kind: "empty" };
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

/** Per-call PPT HTTP timeout (connect + headers + body). */
export const PPT_FETCH_TIMEOUT_MS = 10_000;

/**
 * Fetch the per-grade eBay sold data for a TCGplayer product ID in one
 * 2-credit call and classify the response (see the module docblock).
 * Caller is responsible for budget gating (consume_ppt_call) BEFORE calling,
 * and for caching `not_found` / `empty` in ppt_lookup_misses. Never throws:
 * a timeout, abort, network error or body-read error is `unavailable`.
 */
export async function fetchPptGradedByTcgplayerId(
  apiKey: string,
  tcgplayerProductId: number | string,
): Promise<PptGradedFetchResult> {
  // days=90 balances recency against sample size for the sold aggregates.
  const url = `${PPT_BASE}/cards?tcgPlayerId=${encodeURIComponent(String(tcgplayerProductId))}&includeEbay=true&days=90`;

  let res: Response;
  let text: string;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      // A hung PPT call would otherwise hold the worker's per-item budget.
      signal: AbortSignal.timeout(PPT_FETCH_TIMEOUT_MS),
    });
  } catch (e) {
    return { kind: "unavailable", reason: fetchFailureReason("ppt_fetch_error", e) };
  }
  try {
    // The same timeout signal covers the body: a stalled body aborts here.
    text = await res.text();
  } catch (e) {
    return { kind: "unavailable", reason: fetchFailureReason("ppt_body_read_error", e) };
  }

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
  if (card == null) return { kind: "not_found" };

  const graded = extractPptGradedSold(card);
  if (graded.kind === "unrecognized") {
    // Log the shape so the extractor can be extended against reality. Never
    // cached: a missing/renamed host or an unparseable grade key must keep
    // showing up here, not go quiet for a 7-day TTL. The key lists come
    // first because prod logs truncate long lines.
    console.log("[ppt_graded_unrecognized_shape]", JSON.stringify({
      reason: graded.reason,
      tcgplayerProductId: String(tcgplayerProductId),
      ebay_keys: graded.ebayKeys,
      host_keys: graded.hostKeys,
      sample: graded.sample,
    }));
    return { kind: "unavailable", reason: graded.reason };
  }
  return graded;
}

/** ppt_timeout / ppt_aborted for an aborted signal; `<prefix>:<message>` otherwise. */
function fetchFailureReason(prefix: string, e: unknown): string {
  const name = (e as { name?: string } | null)?.name;
  if (name === "TimeoutError") return "ppt_timeout";
  if (name === "AbortError") return "ppt_aborted";
  return `${prefix}:${String((e as Error | null)?.message ?? e).slice(0, 80)}`;
}
