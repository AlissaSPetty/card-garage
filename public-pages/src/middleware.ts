import { defineMiddleware } from "astro:middleware";

// Best-effort anonymous rate limiting for the card pages (per instance,
// in-memory). Real protection belongs at the CDN/edge in front of this app —
// this only blunts naive scrapers hitting the origin directly.
const WINDOW_MS = 60_000;
const LIMIT_PER_WINDOW = 120;
const MAX_TRACKED_IPS = 10_000;

const hits = new Map<string, { count: number; resetAt: number }>();

export const onRequest = defineMiddleware((ctx, next) => {
  const path = new URL(ctx.request.url).pathname;
  if (!path.startsWith("/card/")) return next();

  let ip = "unknown";
  try {
    ip = ctx.clientAddress;
  } catch {
    // clientAddress unavailable (e.g. during build) — don't rate limit.
    return next();
  }

  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || entry.resetAt <= now) {
    if (hits.size >= MAX_TRACKED_IPS) hits.clear();
    hits.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return next();
  }
  entry.count += 1;
  if (entry.count > LIMIT_PER_WINDOW) {
    return new Response("Too many requests", {
      status: 429,
      headers: { "Retry-After": String(Math.ceil((entry.resetAt - now) / 1000)) },
    });
  }
  return next();
});
