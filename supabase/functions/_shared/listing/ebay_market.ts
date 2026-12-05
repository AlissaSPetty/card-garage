import type { CompResult } from "./types.ts";
import {
  ebayApiOrigin,
  ebayOAuthTokenUrl,
  ebayUseSandbox,
} from "./ebay_env.ts";
import type { ShippingEntry } from "./rss_market.ts";
import { MAX_BROWSE_PRICE_CENTS, MAX_SHIPPING_USD } from "./plausibility.ts";

/** Result of a sold-comps fetch, regardless of which source produced it. */
export type SoldCompsFetchResult = {
  averageCents: number | null;
  /**
   * How many sold listings back averageCents.
   *   0    = verified empty (we looked, there were no sales) — the ONLY value
   *          that makes processSoldFinish() treat the result as a clean empty.
   *   null = the SOURCE provides no count (PriceCharting returns a bare current
   *          aggregate: no sample size, no sale count, no recency). Never
   *          fabricate a 1 for this case — see soldSampleCountLabel() and
   *          market_sold_comps.sample_size's comment (20261050000000).
   */
  sampleSize: number | null;
  /**
   * Where the value came from: observed | pricecharting | browse_estimate | none.
   * (pokemonpricetracker stopped being a sold source on 2026-11-30 — PPT is
   * graded-only upstream; historical rows keep the label.)
   */
  source: string;
  minCents?: number | null;
  maxCents?: number | null;
  mostRecentSoldCents?: number | null;
  mostRecentSoldEndAt?: string | null;
  raw?: Record<string, unknown>;
  /** For source=observed: weighted avg confidence of underlying events (1.0 = all qty-delta). */
  sourceConfidence?: number | null;
};

/** Active BIN listing from Browse `item_summary` search. */
export interface BrowseBinListing {
  itemId: string;
  itemWebUrl: string;
  priceCents: number;
  shipping: ShippingEntry;
  /** ISO date `YYYY-MM-DD` when API provides creation/listing time. */
  listedDate: string | null;
  /** eBay-reported item condition (e.g. "Ungraded", "Graded", "New", "Used"); null when the summary omits it. */
  condition: string | null;
  /**
   * Seller's listing title (item_summary.title). Optional: absent on older
   * fixtures / summaries without one. Feeds deal_listing_identity.ts and is
   * stored as market_rss_cards.listing_title — never as rss_title.
   */
  title?: string | null;
  /** item_summary.leafCategoryIds[0] (eBay leaf category id), when present. */
  leafCategoryId?: string | null;
  /** item_summary.conditionId (numeric eBay condition id as a string), when present. */
  conditionId?: string | null;
}

function browseBase(): string {
  return `${ebayApiOrigin()}/buy/browse/v1`;
}

/** Per-isolate token cache — client-credentials tokens are valid ~2 h, and
 *  fetching one from eBay costs 300–800 ms. Keyed by appId so a credential
 *  change never serves a stale token. Warm isolates (the common case for the
 *  user-facing market-comps-card-fetch path) skip the round trip entirely. */
let tokenCache: { appId: string; token: string; expiresAtMs: number } | null =
  null;

/**
 * Application-derived OAuth token (client credentials) for Browse API search only.
 */
export async function ebayClientCredentialsToken(
  appId: string,
  certId: string,
): Promise<string> {
  if (
    tokenCache &&
    tokenCache.appId === appId &&
    Date.now() < tokenCache.expiresAtMs
  ) {
    return tokenCache.token;
  }
  const basic = btoa(`${appId}:${certId}`);
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    scope: "https://api.ebay.com/oauth/api_scope",
  });
  const res = await fetch(ebayOAuthTokenUrl(), {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basic}`,
    },
    body,
  });
  if (!res.ok) {
    const t = await res.text();
    const tokenUrl = ebayOAuthTokenUrl();
    const sandbox = ebayUseSandbox();
    const hint =
      res.status === 401 && /invalid_client/i.test(t)
        ? ` (token host: ${tokenUrl}; EBAY_USE_SANDBOX=${sandbox}. Production keys: api.ebay.com; omit EBAY_USE_SANDBOX or set false. Sandbox keys: set EBAY_USE_SANDBOX=true. Keys must be Client ID + secret from the same eBay app row.)`
        : "";
    throw new Error(`eBay token error: ${res.status} ${t}${hint}`);
  }
  const j = await res.json();
  const token = j.access_token as string;
  const expiresInSec = Number(j.expires_in);
  // Refresh 60 s early; fall back to 55 min if eBay omits/garbles expires_in.
  const ttlMs =
    Number.isFinite(expiresInSec) && expiresInSec > 120
      ? (expiresInSec - 60) * 1000
      : 55 * 60 * 1000;
  tokenCache = { appId, token, expiresAtMs: Date.now() + ttlMs };
  return token;
}

interface BrowseItem {
  price?: { value: string; currency?: string };
}

function shippingEntryFromBrowseSummary(
  item: Record<string, unknown>,
): ShippingEntry {
  const opts = item.shippingOptions;
  if (!Array.isArray(opts) || opts.length === 0) return "unknown";
  const first = opts[0] as Record<string, unknown> | undefined;
  const cost = first?.shippingCost as Record<string, unknown> | undefined;
  const val = cost?.value;
  if (val == null) return "unknown";
  const n = Number.parseFloat(String(val));
  if (Number.isNaN(n)) return "unknown";
  if (n <= 0) return "free";
  if (n > MAX_SHIPPING_USD) return "unknown";
  return Math.round(n * 100);
}

function listedDateFromBrowseSummary(
  item: Record<string, unknown>,
): string | null {
  const raw = item.itemCreationDate ?? item.itemEndDate;
  if (raw == null || typeof raw !== "string") return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function conditionFromBrowseSummary(item: Record<string, unknown>): string | null {
  const raw = item.condition;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Trimmed non-empty string (numbers stringified), else null. */
function optionalSummaryString(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** First entry of item_summary.leafCategoryIds, when it is a non-empty array. */
function leafCategoryIdFromBrowseSummary(item: Record<string, unknown>): string | null {
  const ids = item.leafCategoryIds;
  if (!Array.isArray(ids) || ids.length === 0) return null;
  return optionalSummaryString(ids[0]);
}

/** eBay Browse `errors[]`: ACCESS / REQUEST throttling (e.g. errorId 2001 — "Too many requests."). */
function browseErrorsIndicateRateLimit(json: Record<string, unknown>): boolean {
  const errs = json.errors;
  if (!Array.isArray(errs)) return false;
  for (const e of errs) {
    if (typeof e !== "object" || e === null) continue;
    const o = e as Record<string, unknown>;
    const id = Number(o.errorId);
    if (id === 2001) return true;
    const domain = String(o.domain ?? "").toUpperCase();
    const category = String(o.category ?? "").toUpperCase();
    if (domain === "ACCESS" && category === "REQUEST") return true;
  }
  return false;
}

function parseRetryAfterMs(res: Response): number | null {
  const raw = res.headers.get("Retry-After");
  if (raw == null || raw.trim() === "") return null;
  const sec = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(sec) || sec < 0) return null;
  return Math.min(120_000, sec * 1000);
}

/** eBay Browse may return 429 or a JSON error such as "The request limit has been reached for the resource." */
function browseResponseIsRateLimited(
  status: number,
  bodyText: string,
  json: Record<string, unknown>,
): boolean {
  if (status === 429) return true;
  if (browseErrorsIndicateRateLimit(json)) return true;
  const blob = `${bodyText} ${JSON.stringify(json)}`.toLowerCase();
  if (
    blob.includes("request limit") ||
    blob.includes("rate limit") ||
    blob.includes("too many requests")
  ) {
    return true;
  }
  if (blob.includes("exceeded") && blob.includes("quota")) return true;
  return false;
}

export function parseBrowseItemSummaries(
  data: Record<string, unknown>,
): BrowseBinListing[] {
  const summaries = data.itemSummaries;
  if (!Array.isArray(summaries)) return [];

  const items: BrowseBinListing[] = [];
  for (const raw of summaries) {
    const item = raw as Record<string, unknown>;
    const itemId = String(item.itemId ?? "").trim();
    const itemWebUrl = String(item.itemWebUrl ?? "").trim();
    const priceBlock = item.price as Record<string, unknown> | undefined;
    const pv = priceBlock?.value;
    if (!itemId || !itemWebUrl || pv == null) continue;
    const n = Math.round(Number.parseFloat(String(pv)) * 100);
    if (Number.isNaN(n) || n <= 0 || n > MAX_BROWSE_PRICE_CENTS) continue;
    items.push({
      itemId,
      itemWebUrl,
      priceCents: n,
      shipping: shippingEntryFromBrowseSummary(item),
      listedDate: listedDateFromBrowseSummary(item),
      condition: conditionFromBrowseSummary(item),
      title: optionalSummaryString(item.title),
      leafCategoryId: leafCategoryIdFromBrowseSummary(item),
      conditionId: optionalSummaryString(item.conditionId),
    });
  }
  return items;
}

/** Tuned for Supabase Edge CPU/time: long retry chains cause 504 / WORKER_LIMIT. Override via MARKET_COMPS_BROWSE_MAX_RETRIES. */
function browseRateLimitMaxAttempts(): number {
  const g = globalThis as {
    Deno?: { env: { get: (k: string) => string | undefined } };
  };
  const raw = g.Deno?.env.get("MARKET_COMPS_BROWSE_MAX_RETRIES")?.trim();
  if (!raw) return 4;
  const n = Number(raw);
  return Math.min(10, Math.max(1, Number.isFinite(n) ? n : 4));
}

const BROWSE_RATE_LIMIT_BACKOFF_CAP_MS = 8_000;
const BROWSE_RATE_LIMIT_BASE_BACKOFF_MS = 1_200;

async function searchBrowseBinListingsOnce(
  token: string,
  query: string,
  limit: number,
): Promise<{
  items: BrowseBinListing[];
  error?: string;
  status?: number;
  rateLimited?: boolean;
  /** Server hint (seconds → ms), when eBay sends Retry-After */
  retryAfterMs?: number | null;
}> {
  const q = encodeURIComponent(query.slice(0, 120));
  const url =
    `${browseBase()}/item_summary/search?q=${q}&limit=${limit}&filter=buyingOptions:{FIXED_PRICE}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
    },
  });

  const retryAfterMs = parseRetryAfterMs(res);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    /* non-JSON error body */
  }

  if (!res.ok) {
    const rateLimited = browseResponseIsRateLimited(res.status, text, json);
    return {
      items: [],
      error: text.slice(0, 500),
      status: res.status,
      rateLimited,
      retryAfterMs,
    };
  }

  const errs = json.errors;
  if (Array.isArray(errs) && errs.length > 0) {
    const rateLimited = browseResponseIsRateLimited(res.status, text, json);
    return {
      items: [],
      error: text.slice(0, 500),
      status: res.status,
      rateLimited,
      retryAfterMs,
    };
  }

  return { items: parseBrowseItemSummaries(json) };
}

/**
 * Active fixed-price (BIN) listings for a search query (US marketplace).
 * Retries with backoff when eBay returns a rate limit / quota error.
 */
export async function searchBrowseBinListings(
  token: string,
  query: string,
  limit = 25,
): Promise<{ items: BrowseBinListing[]; error?: string; status?: number }> {
  const maxAttempts = browseRateLimitMaxAttempts();
  let last: Awaited<ReturnType<typeof searchBrowseBinListingsOnce>> | undefined;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) {
      let backoff = Math.min(
        BROWSE_RATE_LIMIT_BACKOFF_CAP_MS,
        BROWSE_RATE_LIMIT_BASE_BACKOFF_MS * 2 ** (attempt - 1),
      );
      if (last?.retryAfterMs != null) {
        backoff = Math.max(backoff, last.retryAfterMs);
      }
      await new Promise((r) => setTimeout(r, backoff));
    }
    last = await searchBrowseBinListingsOnce(token, query, limit);
    if (!last.error) return last;
    if (!last.rateLimited) return last;
  }
  return last ?? { items: [] };
}

/**
 * Uses active Buy-It-Now listings as a market proxy (sold comps need Terapeak/partner access).
 * Takes price values from first page, returns medians as daily/weekly same value for v1.
 */
export async function fetchMarketCompsBrowse(
  token: string,
  query: string,
  limit = 25,
): Promise<CompResult> {
  const q = encodeURIComponent(query.slice(0, 120));
  const url =
    `${browseBase()}/item_summary/search?q=${q}&limit=${limit}&filter=buyingOptions:{FIXED_PRICE}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
    },
  });

  if (!res.ok) {
    const t = await res.text();
    return {
      dailyMedianCents: null,
      weeklyMedianCents: null,
      sampleSize: 0,
      raw: { error: t, status: res.status },
    };
  }

  const data = await res.json();
  const items: BrowseItem[] = data.itemSummaries ?? [];
  const cents: number[] = [];
  for (const it of items) {
    const v = it.price?.value;
    if (v != null) {
      const n = Math.round(parseFloat(v) * 100);
      if (!Number.isNaN(n)) cents.push(n);
    }
  }

  cents.sort((a, b) => a - b);
  const median = cents.length
    ? cents[Math.floor(cents.length / 2)]
    : null;
  const average = cents.length
    ? Math.round(cents.reduce((sum, c) => sum + c, 0) / cents.length)
    : null;

  return {
    dailyMedianCents: median,
    weeklyMedianCents: median,
    averageCents: average,
    sampleSize: cents.length,
    raw: { itemCount: items.length },
  };
}

/** Stub for tests / missing credentials */
export function mockComps(fixedCents: number): CompResult {
  return {
    dailyMedianCents: fixedCents,
    weeklyMedianCents: fixedCents,
    averageCents: fixedCents,
    sampleSize: 5,
    raw: { mock: true },
  };
}
