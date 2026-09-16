/**
 * PriceCharting sold-price source (Premium "API Access" tier, $6/mo).
 *
 * The SECOND real-sold vendor, added 2026-09-09 after the feasibility spike
 * (docs/PRICECHARTING_FEASIBILITY_SPIKE.md) measured that real-sold SUPPLY —
 * not query quality or throughput — is the binding constraint: PPT structurally
 * misses vintage / staff / prerelease / error / Worlds / Professor-Program
 * singles, and no amount of re-enqueuing manufactures data it does not have.
 *
 * Two endpoints, base https://www.pricecharting.com:
 *   GET /api/products?t=<token>&q=<name + set>  — full-text search, up to 20
 *       matches. Used ONCE per card to resolve a catalog row -> a PriceCharting
 *       product id, which is then cached in pokemon_card_pricecharting_id.
 *   GET /api/product?t=<token>&id=<id>          — one product.
 *
 * ONE relevant field: `loose-price` = the ungraded / raw value, already in
 * INTEGER PENNIES (PriceCharting's own convention matches our `_cents`
 * columns — no unit conversion, and never a dollars parse). The Premium tier
 * returns NO graded fields (confirmed by a live API test, 2026-09-09), so this
 * integration is entirely ungraded; do not add a graded path speculatively.
 *
 * HARD LIMITATION that shapes everything downstream: the API returns a current
 * aggregate value ONLY — no sample size, no sale count, no recency, no history.
 * A sold comp written from this source therefore carries sample_size NULL
 * ("the source provides no count"), never a fabricated 1.
 *
 * Auth: a 40-character token passed as the `t` query param, held in Supabase
 * Vault as PRICECHARTING_API_KEY. Fail-soft when unset (mirrors pptApiKey()).
 *
 * Rate limit: 1 call/second. The CALLER is responsible for volume control via
 * consume_pricecharting_call(); this module does no throttling of its own.
 */
import { MAX_PLAUSIBLE_PRICE_USD } from "./plausibility.ts";

const PRICE_CHARTING_BASE = "https://www.pricecharting.com";

/** Ceiling in cents, shared with the other price sources' plausibility bound. */
const MAX_PLAUSIBLE_PRICE_CENTS = MAX_PLAUSIBLE_PRICE_USD * 100;

export function priceChartingApiKey(): string | null {
  const g = globalThis as {
    Deno?: { env: { get: (k: string) => string | undefined } };
  };
  const key = g.Deno?.env.get("PRICECHARTING_API_KEY")?.trim();
  return key || null;
}

export type PriceChartingMatch = {
  /** PriceCharting product id (their `id` field, coerced to string). */
  id: string;
  /** The matched `product-name`, kept for the mapping table's audit trail. */
  name: string;
  /**
   * The matched `console-name` (encodes the set, e.g. "Pokemon Neo Destiny").
   * Stored in the mapping table for the operator verification pass; also the
   * raw signal behind console_name_mismatch detection: after stripping the
   * "Pokemon " prefix it should equal our catalog's card_set. Null when absent.
   */
  consoleName: string | null;
  /**
   * True when the top two results are the same product under different
   * consoles/sets (e.g. two "Judge [Professor Program]" entries), so the
   * top-1 pick is a coin flip. Recorded on the mapping row and logged, NOT
   * a refusal — a low-confidence value is still better than no value, and
   * flagging it is what makes a verification pass possible.
   */
  lowConfidence: boolean;
  /**
   * `loose-price` already extracted from the search response (the /api/products
   * endpoint returns the same field as /api/product). Non-null when the search
   * hit carries a usable ungraded price, null when it is absent/zero/implausible.
   * Callers should use this and skip the second /api/product fetch.
   */
  loosePriceCents: number | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** Normalized product-name for the ambiguity test: case- and space-insensitive. */
function normalizeProductName(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * True when the top two search hits are indistinguishable by product-name —
 * either identical, or one a prefix of the other. That is exactly the shape a
 * cross-set collision takes on PriceCharting (the same promo card catalogued
 * under several `console-name`s), and it is the only ambiguity signal the
 * search response carries: it returns no score and no set we can match on.
 * Pure + exported for Jest.
 */
export function searchMatchIsLowConfidence(
  productNames: string[],
): boolean {
  if (productNames.length < 2) return false;
  const a = normalizeProductName(productNames[0] ?? "");
  const b = normalizeProductName(productNames[1] ?? "");
  if (!a || !b) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

/**
 * True when PriceCharting's console-name is consistent with our catalog's
 * card_set. Strips the "Pokemon " prefix from console-name (case-insensitive)
 * before comparing, since PriceCharting always includes it and we don't.
 *
 * Returns true (no mismatch flagged) when either value is absent — absence is
 * not a set mismatch, just missing data. The mismatch signal is only meaningful
 * when both sides are present.
 *
 * Pure + exported for Jest.
 */
export function consoleNameMatchesCardSet(
  consoleName: string | null,
  cardSet: string | null,
): boolean {
  if (!consoleName || !cardSet) return true;
  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const pcSet = normalize(consoleName.replace(/^pokemon\s+/i, ""));
  return pcSet === normalize(cardSet);
}

/**
 * Pull the best match out of a /api/products response envelope.
 * Pure + exported for Jest. Returns null rather than guessing when the shape is
 * unrecognized or the top hit carries no usable id — the mapping table records
 * that as "searched, no match" and we never search the card again.
 */
export function extractPriceChartingMatch(body: unknown): PriceChartingMatch | null {
  const root = asRecord(body);
  if (!root) return null;
  const raw = root.products ?? root.data ?? root.results;
  if (!Array.isArray(raw)) return null;

  const rows = raw.map(asRecord).filter((r): r is Record<string, unknown> => r != null);
  if (rows.length === 0) return null;

  const top = rows[0];
  const id = top["id"];
  const idStr = typeof id === "string" || typeof id === "number" ? String(id).trim() : "";
  if (!idStr) return null;

  const nameRaw = top["product-name"];
  const name = typeof nameRaw === "string" ? nameRaw.trim() : "";

  const consoleNameRaw = top["console-name"];
  const consoleName = typeof consoleNameRaw === "string" && consoleNameRaw.trim()
    ? consoleNameRaw.trim()
    : null;

  const names = rows
    .map((r) => (typeof r["product-name"] === "string" ? r["product-name"] as string : ""))
    .filter((n) => n !== "");

  return {
    id: idStr,
    name,
    consoleName,
    lowConfidence: searchMatchIsLowConfidence(names),
    // The search response already includes loose-price — extract it here so the
    // caller can skip the second /api/product fetch on first pass.
    loosePriceCents: extractLoosePriceCents(top),
  };
}

/**
 * Extracts the number after '#' from a PriceCharting product-name.
 *
 * "Shining Charizard #107"        → "107"
 * "Judge [Professor Program] #BW100" → "bw100"
 * Returns null when no '#N' pattern is present or the input is empty.
 * Result is lowercased so callers can compare against a normalised catalog value.
 *
 * Pure + exported for Jest.
 */
export function extractPriceChartingCardNumber(productName: string | null): string | null {
  if (!productName) return null;
  const m = productName.match(/#([A-Za-z0-9]+)/);
  if (!m) return null;
  return m[1].toLowerCase();
}

/**
 * True when the number embedded in a PriceCharting product-name matches the
 * primary number from our catalog's card_number.
 *
 * "Charizard #4" vs "4/102"   → extract "4" vs "4"     → match → true (no mismatch)
 * "Pikachu #25"  vs "4/102"   → extract "25" vs "4"    → mismatch → false
 * "Foo #004/102" vs "4/102"   → "004" stripped to "4"  → match → true
 *
 * Returns true (no mismatch) when either side has no number — absence of a
 * '#N' in the product-name, or a blank/null catalog card_number, is not a
 * mismatch signal; the caller records the flag only when both sides speak.
 *
 * Pure + exported for Jest.
 */
export function cardNumberMatchesProductName(
  productName: string | null,
  cardNumber: string | null,
): boolean {
  const pcNum = extractPriceChartingCardNumber(productName);
  if (!pcNum) return true;

  const raw = (cardNumber ?? "").trim();
  if (!raw) return true;

  // Take the portion before the first '/'.
  const primary = raw.split("/")[0].trim().toLowerCase();
  if (!primary) return true;

  // Strip leading zeros for purely numeric values so "004" == "4".
  const normalize = (s: string): string =>
    /^\d+$/.test(s) ? String(parseInt(s, 10)) : s;

  return normalize(pcNum) === normalize(primary);
}

/**
 * Pull `loose-price` (ungraded, integer pennies) out of a /api/product response.
 * Pure + exported for Jest.
 *
 * Returns null for a missing key, a non-integer, zero (PriceCharting's "we
 * track this product but have no ungraded value" marker), a negative, or a
 * value past the shared plausibility ceiling. Null means "no value" — the
 * caller falls through to the next source, it is NOT a verified empty.
 */
export function extractLoosePriceCents(body: unknown): number | null {
  const root = asRecord(body);
  if (!root) return null;
  const raw = root["loose-price"];
  const n = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
  if (!Number.isFinite(n) || !Number.isInteger(n)) return null;
  if (n <= 0 || n > MAX_PLAUSIBLE_PRICE_CENTS) return null;
  return n;
}

/**
 * Resolve a catalog card to a PriceCharting product id.
 *
 * Caller passes the ALREADY-STRIPPED name (stripNameQualifiers) plus the set —
 * PriceCharting's own tagging ("[Professor Program]") does not match
 * TCGplayer's ("(National Championships) [Staff]"), so the qualifier text is
 * noise in a full-text query either way.
 *
 * Returns null when the token is unset, the request fails, or nothing matched.
 * Never throws.
 */
export async function searchPriceCharting(
  token: string | null,
  name: string,
  cardSet: string | null,
): Promise<PriceChartingMatch | null> {
  if (!token) {
    console.warn("[pricecharting] PRICECHARTING_API_KEY unset — search skipped");
    return null;
  }
  const q = [name, cardSet ?? ""].map((s) => s.trim()).filter(Boolean).join(" ");
  if (!q) return null;

  const url = `${PRICE_CHARTING_BASE}/api/products?t=${encodeURIComponent(token)}&q=${
    encodeURIComponent(q)
  }`;

  let res: Response;
  try {
    res = await fetch(url);
  } catch (e) {
    console.error("[pricecharting] search fetch error:", (e as Error).message.slice(0, 120));
    return null;
  }
  const text = await res.text();
  if (!res.ok) {
    console.error(`[pricecharting] search http_${res.status}:`, text.slice(0, 120));
    return null;
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    console.error("[pricecharting] search non_json:", text.slice(0, 120));
    return null;
  }

  const match = extractPriceChartingMatch(body);
  if (match?.lowConfidence) {
    // Surfaced for the verification pass the spike calls for — the mapping row
    // also stores the flag, so these are queryable later, not just log noise.
    console.log("[pricecharting_low_confidence_match]", JSON.stringify({
      query: q,
      matched: match.name,
      id: match.id,
    }));
  }
  return match;
}

/**
 * Fetch the ungraded (`loose-price`) value in cents for a PriceCharting id.
 * Returns null when the token is unset, the request fails, or the product has
 * no usable ungraded value. Never throws.
 */
export async function fetchPricechartingLoosePrice(
  token: string | null,
  id: string,
): Promise<number | null> {
  if (!token) {
    console.warn("[pricecharting] PRICECHARTING_API_KEY unset — fetch skipped");
    return null;
  }
  if (!id.trim()) return null;

  const url = `${PRICE_CHARTING_BASE}/api/product?t=${encodeURIComponent(token)}&id=${
    encodeURIComponent(id)
  }`;

  let res: Response;
  try {
    res = await fetch(url);
  } catch (e) {
    console.error("[pricecharting] product fetch error:", (e as Error).message.slice(0, 120));
    return null;
  }
  const text = await res.text();
  if (!res.ok) {
    console.error(`[pricecharting] product http_${res.status}:`, text.slice(0, 120));
    return null;
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    console.error("[pricecharting] product non_json:", text.slice(0, 120));
    return null;
  }
  return extractLoosePriceCents(body);
}
