import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Stripe from "https://esm.sh/stripe@17?target=deno";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// Maps a Stripe price ID to the billing tier enum value. Returns null when
// the price ID is empty or doesn't match any configured tier — callers must
// NOT default to a paid tier on null (2026-07-14 hardening: this used to
// build its map with `?? ""` keys, which (a) let an unset tier env var's
// empty-string key collide with a missing line-item priceId, and (b)
// defaulted every unrecognized price to "seller_pro", the top paid tier).
function tierForPriceId(priceId: string): string | null {
  if (!priceId) return null;
  const map: Record<string, string> = {};
  const configured: Array<[string | undefined, string]> = [
    [Deno.env.get("STRIPE_SELLER_PRO_MONTHLY_PRICE_ID"), "seller_pro"],
    [Deno.env.get("STRIPE_COLLECTOR_PRO_MONTHLY_PRICE_ID"), "collector_pro"],
    [Deno.env.get("STRIPE_COLLECTOR_SELLER_MONTHLY_PRICE_ID"), "collector_seller"],
    [Deno.env.get("STRIPE_SHOP_MONTHLY_PRICE_ID"), "shop"],
  ];
  for (const [envPriceId, tier] of configured) {
    if (envPriceId) map[envPriceId] = tier;
  }
  return map[priceId] ?? null;
}

// Maps a Stripe subscription status to the local enum value.
function localStatus(stripeStatus: Stripe.Subscription.Status): string {
  const map: Record<string, string> = {
    active: "active",
    trialing: "trialing",
    past_due: "past_due",
    canceled: "canceled",
    incomplete: "incomplete",
    incomplete_expired: "canceled",
    unpaid: "past_due",
    paused: "past_due",
  };
  return map[stripeStatus] ?? "active";
}

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!stripeKey || !webhookSecret) return json({ error: "Stripe not configured" }, 500);

  // Pinned API version: Stripe moved `subscription.current_period_end` off the
  // subscription object onto line items starting with 2025-xx-xx versions. This
  // handler reads that field via an `as`-cast Stripe.Subscription, so bumping this
  // version would null period tracking silently (no type error) — verify that field
  // still exists on the raw event payload before ever changing this string.
  const stripe = new Stripe(stripeKey, {
    apiVersion: "2024-06-20",
    httpClient: Stripe.createFetchHttpClient(),
  });

  // Verify Stripe signature before touching the DB
  const sig = req.headers.get("stripe-signature");
  if (!sig) return json({ error: "Missing stripe-signature header" }, 400);

  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, sig, webhookSecret);
  } catch (err) {
    return json({ error: `Invalid signature: ${err}` }, 400);
  }

  const admin = serviceClient();

  // Idempotency: record the event ID; bail if already processed
  const { count } = await admin
    .from("stripe_webhook_events")
    .insert({ id: event.id }, { count: "exact" })
    .select()
    .then((r) => ({ count: r.count }));

  if (count === 0) {
    // Conflict — duplicate event; safe to ack
    return json({ received: true, duplicate: true });
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.mode !== "subscription") break;

      const customerId = session.customer as string;
      const subscriptionId = session.subscription as string;

      // Retrieve the subscription to get price + status
      const sub = await stripe.subscriptions.retrieve(subscriptionId);
      const priceId = sub.items.data[0]?.price.id ?? "";
      const tier = tierForPriceId(priceId);
      if (tier === null) {
        console.error(
          `stripe-webhook: checkout.session.completed with unrecognized price ID "${priceId || "(empty)"}" — leaving tier unchanged (row default is free on first insert)`,
        );
      }
      const status = localStatus(sub.status);
      const periodEnd = sub.current_period_end
        ? new Date(sub.current_period_end * 1000).toISOString()
        : null;

      await admin
        .from("billing_subscriptions")
        .upsert(
          {
            stripe_customer_id: customerId,
            stripe_subscription_id: subscriptionId,
            ...(tier !== null ? { tier } : {}),
            status,
            current_period_end: periodEnd,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "stripe_customer_id" },
        );
      break;
    }

    case "customer.subscription.updated": {
      const sub = event.data.object as Stripe.Subscription;
      const priceId = sub.items.data[0]?.price.id ?? "";
      const tier = tierForPriceId(priceId);
      if (tier === null) {
        console.error(
          `stripe-webhook: customer.subscription.updated with unrecognized price ID "${priceId || "(empty)"}" — leaving tier unchanged`,
        );
      }
      const status = localStatus(sub.status);
      const periodEnd = sub.current_period_end
        ? new Date(sub.current_period_end * 1000).toISOString()
        : null;

      await admin
        .from("billing_subscriptions")
        .update({
          stripe_subscription_id: sub.id,
          ...(tier !== null ? { tier } : {}),
          status,
          current_period_end: periodEnd,
          updated_at: new Date().toISOString(),
        })
        .eq("stripe_customer_id", sub.customer as string);
      break;
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;

      await admin
        .from("billing_subscriptions")
        .update({
          tier: "free",
          status: "canceled",
          stripe_subscription_id: null,
          current_period_end: null,
          updated_at: new Date().toISOString(),
        })
        .eq("stripe_customer_id", sub.customer as string);
      break;
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      if (!invoice.customer) break;

      await admin
        .from("billing_subscriptions")
        .update({
          status: "past_due",
          updated_at: new Date().toISOString(),
        })
        .eq("stripe_customer_id", invoice.customer as string);
      break;
    }

    default:
      // Unhandled event type — ack silently
      break;
  }

  return json({ received: true });
});
