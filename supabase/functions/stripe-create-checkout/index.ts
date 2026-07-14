import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import Stripe from "https://esm.sh/stripe@17?target=deno";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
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
  const appUrl = Deno.env.get("PUBLIC_APP_URL") ?? "http://localhost:3000";
  const successUrl = body.success_url ?? `${appUrl}/billing?upgraded=1`;
  const cancelUrl = body.cancel_url ?? `${appUrl}/billing`;

  const trialDays = parseInt(Deno.env.get("STRIPE_TRIAL_DAYS") ?? "14", 10);

  // Pinned API version: Stripe moved `subscription.current_period_end` off the
  // subscription object onto line items starting with 2025-xx-xx versions. Handlers
  // elsewhere (stripe-webhook) read that field via an `as`-cast Stripe.Subscription,
  // so bumping this version would null period tracking silently — keep this pin in
  // sync with stripe-webhook/index.ts and verify the field before changing either.
  const stripe = new Stripe(stripeKey, {
    apiVersion: "2024-06-20",
    httpClient: Stripe.createFetchHttpClient(),
  });

  const admin = serviceClient();

  // Get or create the Stripe Customer for this user
  const { data: billing } = await admin
    .from("billing_subscriptions")
    .select("stripe_customer_id")
    .eq("user_id", user.id)
    .single();

  let customerId = billing?.stripe_customer_id ?? null;

  if (!customerId) {
    const customer = await stripe.customers.create({
      email: user.email,
      metadata: { supabase_user_id: user.id },
    });
    customerId = customer.id;

    await admin
      .from("billing_subscriptions")
      .upsert({ user_id: user.id, stripe_customer_id: customerId });
  }

  const sessionParams: Stripe.Checkout.SessionCreateParams = {
    customer: customerId,
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
  };

  if (trialDays > 0) {
    sessionParams.subscription_data = { trial_period_days: trialDays };
  }

  const session = await stripe.checkout.sessions.create(sessionParams);

  return json({ url: session.url });
});
