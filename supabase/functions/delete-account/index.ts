import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import Stripe from "npm:stripe@17.7.0";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

/**
 * delete-account — the /settings danger-zone "Delete forever" action.
 *
 * Destructive and irreversible. JWT-gated (the caller can only ever delete
 * themselves — we derive the uid from the verified token, never from the body).
 * Steps: cancel any live Stripe subscription so no further charges land, hand
 * off any shared binders, then admin.deleteUser(). Every user-owned table
 * references auth.users(id) ON DELETE CASCADE (collections, lots, alerts,
 * watchlist, snapshots, billing, profiles), so the single delete removes all of
 * it. Storage avatars are not FK-linked; we best-effort remove the user's
 * avatar folder too.
 *
 * That cascade is exactly why the binder handoff exists (collaborative binders
 * §9, 20261071000000): user_collections.user_id is the OWNER pointer, so
 * without transfer_binders_on_owner_delete() one member's deletion would take
 * every collaborator's cards in their shared binders with it.
 */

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

  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

  const supabaseAnon = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: auth } } },
  );

  const { data: { user }, error: userErr } = await supabaseAnon.auth.getUser();
  if (userErr || !user) return json({ error: "Invalid session" }, 401);

  const admin = serviceClient();

  // 1. Cancel any live Stripe subscription first, so a webhook that arrives
  //    after the row is gone can't leave a dangling paid subscription.
  const { data: billing } = await admin
    .from("billing_subscriptions")
    .select("stripe_subscription_id")
    .eq("user_id", user.id)
    .maybeSingle();

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  if (billing?.stripe_subscription_id && stripeKey) {
    try {
      const stripe = new Stripe(stripeKey, {
        apiVersion: "2024-06-20" as Stripe.LatestApiVersion,
      });
      await stripe.subscriptions.cancel(billing.stripe_subscription_id);
    } catch (err) {
      // A subscription already canceled/expired throws; that's fine to ignore.
      // A transient Stripe failure should NOT strand a half-deleted account,
      // so log and continue to the user delete.
      console.error(
        `[delete-account] stripe cancel failed user=${user.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  // 2. Best-effort avatar cleanup (not FK-linked to auth.users).
  try {
    const { data: files } = await admin.storage
      .from("avatars")
      .list(user.id);
    if (files && files.length > 0) {
      await admin.storage
        .from("avatars")
        .remove(files.map((f) => `${user.id}/${f.name}`));
    }
  } catch (err) {
    console.error(
      `[delete-account] avatar cleanup failed user=${user.id}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }

  // 3. Collaborative binders §9: hand every shared binder this user owns to
  //    its longest-standing collaborator BEFORE the cascade takes it. Without
  //    this, deleting one member's account destroys other people's cards
  //    (user_collections.user_id is the owner pointer and cascades off
  //    auth.users). Solo binders are deliberately left to cascade.
  //
  //    Best-effort: a transfer failure is logged and the deletion proceeds. It
  //    is a bad outcome (that binder's collaborators lose it to the cascade),
  //    but leaving a live account behind because a handover failed is worse —
  //    the user asked to be deleted, and the Stripe subscription is already
  //    canceled by this point.
  const { error: transferErr } = await admin.rpc(
    "transfer_binders_on_owner_delete",
    { p_leaving_user: user.id },
  );
  if (transferErr) {
    console.error(
      `[delete-account] binder auto-transfer failed user=${user.id}: ${transferErr.message}`,
    );
  }

  // 4. Delete the auth user — cascades every user-owned row.
  const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
  if (delErr) {
    return json({ error: delErr.message }, 500);
  }

  return json({ ok: true });
});
