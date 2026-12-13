import { defineMiddleware } from "astro:middleware";

// Best-effort anonymous rate limiting for the card pages (per instance,
// in-memory). Real protection belongs at the CDN/edge in front of this app —
// this only blunts naive scrapers hitting the origin directly.
const WINDOW_MS = 60_000;
const LIMIT_PER_WINDOW = 120;
const MAX_TRACKED_IPS = 10_000;

const hits = new Map<string, { count: number; resetAt: number }>();

// Edge cache. On Vercel the CDN cached each route's s-maxage response; on
// Cloudflare Workers, Worker responses bypass the zone cache, so without this
// every card page view would be a live Supabase query. Uses the Workers Cache
// API (caches.default), which honours s-maxage. Absent in `astro dev`.
type EdgeCache = { match(req: Request): Promise<Response | undefined>; put(req: Request, res: Response): Promise<void> };
type WaitUntil = { waitUntil(p: Promise<unknown>): void };

function edgeCache(): EdgeCache | null {
  const store = (globalThis as { caches?: { default?: EdgeCache } }).caches;
  return store?.default ?? null;
}

function isEdgeCacheable(res: Response): boolean {
  const cc = res.headers.get("Cache-Control") ?? "";
  return res.status === 200 && /s-maxage=\d+/.test(cc) && !res.headers.has("Set-Cookie");
}

export const onRequest = defineMiddleware(async (ctx, next) => {
  const limited = rateLimit(ctx);
  if (limited) return limited;

  const cache = ctx.request.method === "GET" ? edgeCache() : null;
  if (!cache) return next();

  const hit = await cache.match(ctx.request);
  // Cache API responses have immutable headers, and Astro sets headers on
  // whatever middleware returns — copy into a mutable Response.
  if (hit) return new Response(hit.body, hit);

  const res = await next();
  if (isEdgeCacheable(res)) {
    const put = cache.put(ctx.request, res.clone());
    const runtime = (ctx.locals as { runtime?: { ctx?: WaitUntil } }).runtime;
    if (runtime?.ctx) runtime.ctx.waitUntil(put);
    else await put;
  }
  return res;
});

// Returns a 429 response when the caller is over the limit, else null.
function rateLimit(ctx: { request: Request; clientAddress: string }): Response | null {
  const path = new URL(ctx.request.url).pathname;
  if (!path.startsWith("/card/")) return null;

  let ip = "unknown";
  try {
    ip = ctx.clientAddress;
  } catch {
    // clientAddress unavailable (e.g. during build) — don't rate limit.
    return null;
  }

  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || entry.resetAt <= now) {
    if (hits.size >= MAX_TRACKED_IPS) hits.clear();
    hits.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return null;
  }
  entry.count += 1;
  if (entry.count > LIMIT_PER_WINDOW) {
    return new Response("Too many requests", {
      status: 429,
      headers: { "Retry-After": String(Math.ceil((entry.resetAt - now) / 1000)) },
    });
  }
  return null;
}
