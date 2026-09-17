import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import Stripe from "npm:stripe@17.7.0";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { resolveAppUrl } from "../_shared/app_url.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// return_url was caller-controlled with no origin check — the same
// open-redirect vector remediation Phase 10c closed in stripe-create-checkout
// (2026-07-15 audit finding #2): a crafted portal session bounces the victim
// from a genuine billing.stripe.com page to an attacker URL. Same rule as
// checkout's isAllowedRedirect: exact ORIGIN match against the resolved app URL
// (DEV_APP_URL/LIVE_APP_URL, by environment; see _shared/app_url.ts),
// never a startsWith() prefix check ("https://app.example.com".startsWith
// would also accept "https://app.example.com.evil.com").
function isAllowedRedirect(url: string, appUrl: string): boolean {
  try {
    return new URL(url).origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // Verify user JWT
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

  const supabaseAnon = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: auth } } },
  );

  const { data: { user }, error: userErr } = await supabaseAnon.auth.getUser();
  if (userErr || !user) return json({ error: "Invalid session" }, 401);

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  if (!stripeKey) return json({ error: "Stripe not configured" }, 500);

  const admin = serviceClient();

  const { data: billing, error: billingErr } = await admin
    .from("billing_subscriptions")
    .select("stripe_customer_id")
    .eq("user_id", user.id)
    .single();

  if (billingErr || !billing?.stripe_customer_id) {
    return json({ error: "No Stripe customer found for this account" }, 404);
  }

  const appUrl = resolveAppUrl() ?? "http://localhost:3000";

  let body: { return_url?: string } = {};
  try {
    body = await req.json();
  } catch {
    // optional body
  }

  const returnUrl = body.return_url ?? `${appUrl}/billing`;
  if (body.return_url && !isAllowedRedirect(body.return_url, appUrl)) {
    return json({ error: "return_url must match the app origin" }, 400);
  }

  const stripe = new Stripe(stripeKey, {
    // The pinned SDK only types its own default version literal; the cast keeps the
    // runtime version string exactly as-is (see the note above / stripe-webhook).
    apiVersion: "2024-06-20" as Stripe.LatestApiVersion,
    httpClient: Stripe.createFetchHttpClient(),
  });

  const portalSession = await stripe.billingPortal.sessions.create({
    customer: billing.stripe_customer_id,
    return_url: returnUrl,
  });

  return json({ url: portalSession.url });
});
