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

// Remediation Phase 10c (2026-07-14): price_id was previously accepted
// as-is from the caller — any authenticated user could pass ANY Price ID in
// the Stripe account (test/legacy/promo included), and the webhook's
// tierForPriceId() would then map an unrecognized-but-accepted price however
// its (now-fixed) fallback behaves. Only the four tier prices this app
// actually configures are ever legitimate checkout targets.
function allowedPriceIds(): Set<string> {
  const ids = [
    Deno.env.get("STRIPE_SELLER_PRO_MONTHLY_PRICE_ID"),
    Deno.env.get("STRIPE_COLLECTOR_PRO_MONTHLY_PRICE_ID"),
    Deno.env.get("STRIPE_COLLECTOR_SELLER_MONTHLY_PRICE_ID"),
    Deno.env.get("STRIPE_SHOP_MONTHLY_PRICE_ID"),
  ].filter((v): v is string => Boolean(v && v.trim()));
  return new Set(ids);
}

// success_url/cancel_url were also caller-controlled — an open-redirect
// vector through Stripe Checkout. Requires the ORIGIN to match the resolved app
// URL (DEV_APP_URL/LIVE_APP_URL, by environment; see _shared/app_url.ts)
// exactly (not a startsWith() prefix check: "https://app.example.com".
// startsWith would also accept "https://app.example.com.evil.com").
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

  const defaultPriceId = Deno.env.get("STRIPE_SELLER_PRO_MONTHLY_PRICE_ID");
  if (!defaultPriceId) return json({ error: "Stripe price not configured" }, 500);

  let body: { price_id?: string; success_url?: string; cancel_url?: string } = {};
  try {
    body = await req.json();
  } catch {
    // optional body — use defaults
  }

  const priceId = body.price_id ?? defaultPriceId;
  if (body.price_id && !allowedPriceIds().has(body.price_id)) {
    return json({ error: "Unrecognized price_id" }, 400);
  }

  const appUrl = resolveAppUrl() ?? "http://localhost:3000";
  const successUrl = body.success_url ?? `${appUrl}/billing?upgraded=1`;
  const cancelUrl = body.cancel_url ?? `${appUrl}/billing`;
  if (body.success_url && !isAllowedRedirect(body.success_url, appUrl)) {
    return json({ error: "success_url must match the app origin" }, 400);
  }
  if (body.cancel_url && !isAllowedRedirect(body.cancel_url, appUrl)) {
    return json({ error: "cancel_url must match the app origin" }, 400);
  }

  const trialDays = parseInt(Deno.env.get("STRIPE_TRIAL_DAYS") ?? "14", 10);

  // Pinned API version: Stripe moved `subscription.current_period_end` off the
  // subscription object onto line items starting with 2025-xx-xx versions. Handlers
  // elsewhere (stripe-webhook) read that field via an `as`-cast Stripe.Subscription,
  // so bumping this version would null period tracking silently — keep this pin in
  // sync with stripe-webhook/index.ts and verify the field before changing either.
  const stripe = new Stripe(stripeKey, {
    // The pinned SDK only types its own default version literal; the cast keeps the
    // runtime version string exactly as-is (see the note above / stripe-webhook).
    apiVersion: "2024-06-20" as Stripe.LatestApiVersion,
    httpClient: Stripe.createFetchHttpClient(),
  });

  const admin = serviceClient();

  // Get or create the Stripe Customer for this user
  const { data: billing } = await admin
    .from("billing_subscriptions")
    .select("stripe_customer_id, had_paid_subscription")
    .eq("user_id", user.id)
    .single();

  let customerId = billing?.stripe_customer_id ?? null;
  // Remediation Phase 10d (2026-07-14): had_paid_subscription is a monotonic
  // flag set true by apply_stripe_subscription_event() the first time a
  // subscription id is ever associated with this customer, and never reset
  // — including on cancellation. Without this check, cancel-and-resubscribe
  // granted an infinite string of STRIPE_TRIAL_DAYS-length free trials.
  const hadPaidSubscription = billing?.had_paid_subscription ?? false;

  if (!customerId) {
    const customer = await stripe.customers.create({
      email: user.email,
      metadata: { supabase_user_id: user.id },
    });

    // Race guard (2026-07-15, audit finding #5): two concurrent checkout
    // calls both see a null stripe_customer_id and both create a Stripe
    // customer. The old blind upsert let the LOSER's id overwrite the
    // winner's — if the winner's checkout then completed, the webhook's
    // guarded UPDATE (matched on stripe_customer_id) hit zero rows: payment
    // taken, tier never granted. Claim the slot only while it is still
    // null; the loser discards its own customer and uses the stored one.
    const { data: claimed, error: claimErr } = await admin
      .from("billing_subscriptions")
      .update({ stripe_customer_id: customer.id })
      .eq("user_id", user.id)
      .is("stripe_customer_id", null)
      .select("stripe_customer_id");
    if (claimErr) return json({ error: claimErr.message }, 500);

    if (claimed && claimed.length > 0) {
      customerId = customer.id;
    } else {
      // Lost the race, or no billing row existed at all. Re-read; if a
      // concurrent call won, use its customer id (ours stays orphaned in
      // Stripe — harmless, never charged). A missing row shouldn't happen
      // (handle_new_user provisions it at sign-up) but falls back to the
      // original upsert so checkout still works.
      const { data: after } = await admin
        .from("billing_subscriptions")
        .select("stripe_customer_id")
        .eq("user_id", user.id)
        .maybeSingle();
      customerId = (after?.stripe_customer_id as string | null) ?? null;
      if (!customerId) {
        customerId = customer.id;
        const { error: upsertErr } = await admin
          .from("billing_subscriptions")
          .upsert({ user_id: user.id, stripe_customer_id: customerId });
        if (upsertErr) return json({ error: upsertErr.message }, 500);
      }
    }
  }

  const sessionParams: Stripe.Checkout.SessionCreateParams = {
    customer: customerId,
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
  };

  if (trialDays > 0 && !hadPaidSubscription) {
    sessionParams.subscription_data = { trial_period_days: trialDays };
  }

  const session = await stripe.checkout.sessions.create(sessionParams);

  return json({ url: session.url });
});
