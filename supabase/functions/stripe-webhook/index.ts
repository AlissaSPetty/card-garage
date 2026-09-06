import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Stripe from "npm:stripe@17.7.0";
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
    // The pinned SDK only types its own default version literal; the cast keeps the
    // runtime version string exactly as-is (see the note above).
    apiVersion: "2024-06-20" as Stripe.LatestApiVersion,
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
  //
  // Failure handling (2026-07-15, audit finding #5): processing failures used
  // to be console.error'd and then ACKED — Stripe never retried, and because
  // the idempotency row was already inserted, even a manual "resend webhook"
  // was swallowed as a duplicate. A paying customer could stay on `free`
  // until someone read the runbook. Now: any RPC error, a 'no_row' outcome
  // (see migration 20260806000000), or a thrown exception (e.g. the
  // subscriptions.retrieve call) DELETES this event's idempotency row and
  // returns 500, so Stripe's retry redelivers and reprocesses it. A 'stale'
  // outcome (out-of-order guard correctly rejected an older event) acks
  // normally.
  const eventCreatedIso = new Date(event.created * 1000).toISOString();

  const failure = await (async (): Promise<string | null> => {
    try {
      return await processEvent(stripe, admin, event, eventCreatedIso);
    } catch (e) {
      return `unhandled exception: ${(e as Error).message}`;
    }
  })();

  if (failure) {
    console.error(`stripe-webhook: ${event.type} ${event.id} failed: ${failure}`);
    const { error: cleanupErr } = await admin
      .from("stripe_webhook_events")
      .delete()
      .eq("id", event.id);
    if (cleanupErr) {
      // Row stays; the retry will ack as duplicate — no worse than the old
      // behavior, and the 500 below still surfaces the failure in Stripe's
      // delivery log for a manual resend after the row is cleared.
      console.error(
        `stripe-webhook: failed to clear idempotency row for ${event.id}: ${cleanupErr.message}`,
      );
    }
    return json({ error: failure }, 500);
  }

  return json({ received: true });
});

/**
 * Collaborative Binders §7: bring the customer's data back inside the caps of
 * whatever tier they are now on (migration 20261043000000).
 *
 * Called after every applied subscription.updated / subscription.deleted.
 * `enforce_downgrade_for_user` is TIER-DRIVEN and idempotent — it reads the
 * caps for the tier the row now carries — so calling it on an update that was
 * not a downgrade is a no-op, and calling it twice changes nothing the second
 * time. That is why this does not try to infer "was this a downgrade" from a
 * before/after tier comparison the webhook does not have: the null-price and
 * past_due cases both leave the stored tier PAID (apply_stripe_subscription_event
 * coalesces a null tier to the existing one), so a heuristic here would either
 * miss a real paid→cheaper-paid drop or archive a paying customer's binders on
 * a transient card failure.
 *
 * Returns null on success or a failure description, so a failure fails the
 * whole delivery and Stripe retries — a downgrade that silently didn't enforce
 * is exactly the state the nightly catch-all exists to notice late.
 */
async function enforceDowngrade(
  admin: ReturnType<typeof serviceClient>,
  customerId: string,
): Promise<string | null> {
  const { data: billing, error: lookupErr } = await admin
    .from("billing_subscriptions")
    .select("user_id")
    .eq("stripe_customer_id", customerId)
    .maybeSingle();
  if (lookupErr) return `enforce_downgrade lookup: ${lookupErr.message}`;
  if (!billing?.user_id) {
    // apply_stripe_subscription_event already returned 'applied'/'stale' for
    // this customer, so a missing row here is a genuine anomaly, not the
    // ordinary no_row case the callers handle above.
    return `enforce_downgrade lookup: no billing_subscriptions row for stripe customer ${customerId}`;
  }
  const { error: enforceErr } = await admin.rpc("enforce_downgrade_for_user", {
    p_user_id: billing.user_id,
  });
  if (enforceErr) return `enforce_downgrade_for_user: ${enforceErr.message}`;
  return null;
}

/**
 * Processes one verified, not-yet-seen event. Returns null on success or a
 * failure description; the caller converts a failure into idempotency-row
 * cleanup + a 500 so Stripe redelivers.
 */
async function processEvent(
  stripe: Stripe,
  admin: ReturnType<typeof serviceClient>,
  event: Stripe.Event,
  eventCreatedIso: string,
): Promise<string | null> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.mode !== "subscription") return null;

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

      const { data: outcome, error: applyErr } = await admin.rpc(
        "apply_stripe_subscription_event",
        {
          p_customer_id: customerId,
          p_subscription_id: subscriptionId,
          p_tier: tier,
          p_status: status,
          p_current_period_end: periodEnd,
          p_event_created: eventCreatedIso,
        },
      );
      if (applyErr) {
        return `apply_stripe_subscription_event: ${applyErr.message}`;
      }
      if (outcome === "no_row") {
        return `no billing_subscriptions row for stripe customer ${customerId}`;
      }
      return null;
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

      const { data: outcome, error: applyErr } = await admin.rpc(
        "apply_stripe_subscription_event",
        {
          p_customer_id: sub.customer as string,
          p_subscription_id: sub.id,
          p_tier: tier,
          p_status: status,
          p_current_period_end: periodEnd,
          p_event_created: eventCreatedIso,
        },
      );
      if (applyErr) {
        return `apply_stripe_subscription_event: ${applyErr.message}`;
      }
      if (outcome === "no_row") {
        return `no billing_subscriptions row for stripe customer ${sub.customer as string}`;
      }
      // 'stale' enforces too: the stored row is already at least this fresh,
      // and this delivery may be the RETRY of one that applied the tier change
      // and then failed on enforcement.
      return await enforceDowngrade(admin, sub.customer as string);
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;

      const { data: outcome, error: applyErr } = await admin.rpc(
        "apply_stripe_subscription_event",
        {
          p_customer_id: sub.customer as string,
          p_subscription_id: null,
          p_tier: "free",
          p_status: "canceled",
          p_current_period_end: null,
          p_event_created: eventCreatedIso,
        },
      );
      if (applyErr) {
        return `apply_stripe_subscription_event (deleted): ${applyErr.message}`;
      }
      if (outcome === "no_row") {
        return `no billing_subscriptions row for stripe customer ${sub.customer as string}`;
      }
      // The one event that ALWAYS drops the tier to free, so this is the call
      // that actually archives/flips/trims.
      return await enforceDowngrade(admin, sub.customer as string);
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      if (!invoice.customer) return null;

      const { data: outcome, error: pastDueErr } = await admin.rpc(
        "mark_stripe_subscription_past_due",
        {
          p_customer_id: invoice.customer as string,
          p_event_created: eventCreatedIso,
        },
      );
      if (pastDueErr) {
        return `mark_stripe_subscription_past_due: ${pastDueErr.message}`;
      }
      if (outcome === "no_row") {
        return `no billing_subscriptions row for stripe customer ${invoice.customer as string}`;
      }
      return null;
    }

    default:
      // Unhandled event type — ack silently
      return null;
  }
}
