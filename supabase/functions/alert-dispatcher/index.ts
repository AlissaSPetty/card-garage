/**
 * alert-dispatcher — POST-04 sold-threshold + POST-05 hot-mover-entry alerts.
 *
 * Invoked every 10 min by the alert-dispatcher pg_cron schedule. Pulls due
 * alerts from public.due_sold_threshold_alerts() (alerts whose current
 * market_sold_comps value satisfies the threshold, debounced 24h, and gated
 * on a snapshot having landed since the alert last fired) and
 * public.due_hot_mover_alerts() (alerts on a card that has newly entered
 * dashboard_hot_movers since the alert last fired, per
 * dashboard_hot_mover_entries), "sends" the notification, then marks each
 * alert triggered via mark_alerts_triggered() (generic — keys by alert id,
 * not alert_kind).
 *
 * Email delivery is stubbed pending a provider decision (Resend/Postmark) —
 * see CLAUDE.md. The stub only logs alert/card identifiers, never user
 * emails, matching the no-PII-in-logs rule from the POST-04 spec.
 *
 * Auth: x-cron-secret only, same pattern as the other cron-invoked functions.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function authOk(req: Request): boolean {
  const cron = Deno.env.get("LISTING_CRON_SECRET");
  if (!cron) return false;
  if (req.headers.get("x-cron-secret") === cron) return true;
  const auth = req.headers.get("Authorization");
  return (auth?.startsWith("Bearer ") && auth.slice(7) === cron) || false;
}

type DueSoldAlert = {
  alert_id: string;
  user_id: string;
  pokemon_card_image_id: string;
  card_type: string;
  alert_kind: "sold_above" | "sold_below";
  threshold_cents: number;
  card_name: string;
  average_price_cents: number;
  sample_size: number;
};

type DueHotMoverAlert = {
  alert_id: string;
  user_id: string;
  pokemon_card_image_id: string;
  card_name: string;
  entered_at: string;
};

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!authOk(req)) return json({ error: "Unauthorized" }, 401);

  const admin = serviceClient();

  const [soldResult, hotMoverResult] = await Promise.all([
    admin.rpc("due_sold_threshold_alerts"),
    admin.rpc("due_hot_mover_alerts"),
  ]);
  if (soldResult.error) {
    return json({ ok: false, error: soldResult.error.message }, 500);
  }
  if (hotMoverResult.error) {
    return json({ ok: false, error: hotMoverResult.error.message }, 500);
  }

  const dueSoldAlerts = (soldResult.data ?? []) as DueSoldAlert[];
  const dueHotMoverAlerts = (hotMoverResult.data ?? []) as DueHotMoverAlert[];
  if (dueSoldAlerts.length === 0 && dueHotMoverAlerts.length === 0) {
    return json({ ok: true, dispatched: 0 });
  }

  // Stub send: no email provider wired up yet. Logs identifiers only — never
  // the recipient's email address (POST-04 business rule 5).
  for (const alert of dueSoldAlerts) {
    console.log(
      `[alert-dispatcher] stub-send alert=${alert.alert_id} user=${alert.user_id} ` +
        `card=${alert.pokemon_card_image_id} finish=${alert.card_type} ` +
        `${alert.alert_kind} threshold=${alert.threshold_cents} ` +
        `current=${alert.average_price_cents} sample=${alert.sample_size}`,
    );
  }
  for (const alert of dueHotMoverAlerts) {
    console.log(
      `[alert-dispatcher] stub-send alert=${alert.alert_id} user=${alert.user_id} ` +
        `card=${alert.pokemon_card_image_id} hot_mover_enter entered_at=${alert.entered_at}`,
    );
  }

  const allAlertIds = [
    ...dueSoldAlerts.map((a) => a.alert_id),
    ...dueHotMoverAlerts.map((a) => a.alert_id),
  ];
  const { error: markError } = await admin.rpc("mark_alerts_triggered", {
    p_alert_ids: allAlertIds,
  });
  if (markError) {
    return json({ ok: false, dispatched: 0, error: markError.message }, 500);
  }

  return json({
    ok: true,
    dispatched: allAlertIds.length,
    sold: dueSoldAlerts.length,
    hot_mover: dueHotMoverAlerts.length,
  });
});
