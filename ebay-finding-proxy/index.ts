/**
 * eBay Finding API proxy.
 *
 * eBay's Finding API (svcs.ebay.com) blocks Cloudflare IP ranges with HTTP 503,
 * which affects Supabase Edge Functions running on Deno Deploy. This proxy runs
 * on Fly.io (non-Cloudflare IPs) and forwards requests to svcs.ebay.com.
 *
 * Auth: callers must send x-proxy-secret matching the PROXY_SECRET env var.
 * The proxy forwards path + query string unchanged — no request body is needed
 * for the Finding API (it uses GET with query params only).
 */

const PROXY_SECRET = Deno.env.get("PROXY_SECRET") ?? "";
const EBAY_FINDING_BASE =
  "https://svcs.ebay.com/services/search/FindingService/v1";

Deno.serve({ port: 8080 }, async (req: Request): Promise<Response> => {
  const url = new URL(req.url);

  if (url.pathname === "/health") {
    return new Response("ok");
  }

  if (!PROXY_SECRET || req.headers.get("x-proxy-secret") !== PROXY_SECRET) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const ebayUrl = `${EBAY_FINDING_BASE}${url.search}`;

  const ebayRes = await fetch(ebayUrl);
  const body = await ebayRes.text();

  return new Response(body, {
    status: ebayRes.status,
    headers: {
      "Content-Type": ebayRes.headers.get("Content-Type") ?? "application/json",
    },
  });
});
