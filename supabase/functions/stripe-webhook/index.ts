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

  // Idempotency: record the event ID; bail if already processed.
  //
  // 2026-07-14 hardening (remediation Phase 10a): this used to check
  // `count === 0` on the insert result, but on a duplicate primary key
  // PostgREST returns an ERROR (23505) with `count: null` — `null === 0` is
  // false, so the duplicate branch never fired and every replayed/duplicate
  // Stripe event was fully reprocessed. Any other insert error was also
  // silently discarded (the old code never read `.error` at all), so the
  // table provided no guarantee whatsoever. Now: a 23505 acks as a known
  // duplicate; any other insert error is a real failure and returns 500 so
  // Stripe retries delivery instead of the event being silently dropped.
  const { error: eventLogErr } = await admin
    .from("stripe_webhook_events")
    .insert({ id: event.id });
  if (eventLogErr) {
    if (eventLogErr.code === "23505") {
      return json({ received: true, duplicate: true });
    }
    return json({ error: eventLogErr.message }, 500);
  }

  // Every subscription-state write is applied through apply_stripe_subscription_event()
  // / mark_stripe_subscription_past_due() (migration 20260804000000, remediation
  // Phase 10b) — both apply the write only when this event's `created` timestamp is
  // strictly newer than the row's last_stripe_event_created watermark, so a redelivered
  // or out-of-order event (Stripe does not guarantee delivery order) can never overwrite
  // fresher state with staler state.
  const eventCreatedIso = new Date(event.created * 1000).toISOString();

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

      const { error: applyErr } = await admin.rpc("apply_stripe_subscription_event", {
        p_customer_id: customerId,
        p_subscription_id: subscriptionId,
        p_tier: tier,
        p_status: status,
        p_current_period_end: periodEnd,
        p_event_created: eventCreatedIso,
      });
      if (applyErr) {
        console.error(`stripe-webhook: apply_stripe_subscription_event failed: ${applyErr.message}`);
      }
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

      const { error: applyErr } = await admin.rpc("apply_stripe_subscription_event", {
        p_customer_id: sub.customer as string,
        p_subscription_id: sub.id,
        p_tier: tier,
        p_status: status,
        p_current_period_end: periodEnd,
        p_event_created: eventCreatedIso,
      });
      if (applyErr) {
        console.error(`stripe-webhook: apply_stripe_subscription_event failed: ${applyErr.message}`);
      }
      break;
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;

      const { error: applyErr } = await admin.rpc("apply_stripe_subscription_event", {
        p_customer_id: sub.customer as string,
        p_subscription_id: null,
        p_tier: "free",
        p_status: "canceled",
        p_current_period_end: null,
        p_event_created: eventCreatedIso,
      });
      if (applyErr) {
        console.error(`stripe-webhook: apply_stripe_subscription_event (deleted) failed: ${applyErr.message}`);
      }
      break;
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      if (!invoice.customer) break;

      const { error: pastDueErr } = await admin.rpc("mark_stripe_subscription_past_due", {
        p_customer_id: invoice.customer as string,
        p_event_created: eventCreatedIso,
      });
      if (pastDueErr) {
        console.error(`stripe-webhook: mark_stripe_subscription_past_due failed: ${pastDueErr.message}`);
      }
      break;
    }

    default:
      // Unhandled event type — ack silently
      break;
  }

  return json({ received: true });
});
