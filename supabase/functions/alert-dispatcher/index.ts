/**
 * alert-dispatcher — POST-04 sold-threshold + POST-05 hot-mover-entry +
 * graded (graded-cards plan Phase 3) alerts.
 *
 * Invoked every 10 min by the alert-dispatcher pg_cron schedule. Pulls due
 * alerts from public.due_sold_threshold_alerts() (alerts whose current
 * market_sold_comps value satisfies the threshold, debounced 24h, and gated
 * on a snapshot having landed since the alert last fired),
 * public.due_hot_mover_alerts() (alerts on a card that has newly entered
 * dashboard_hot_movers since the alert last fired, per
 * dashboard_hot_mover_entries), and public.due_graded_sold_alerts() (alerts
 * whose grade's current summary display price satisfies the threshold, gated
 * on price_changed_at), and logs each ("stub-send").
 *
 * Email delivery is stubbed pending a provider decision (Resend/Postmark) —
 * see CLAUDE.md/TEMP.md Phase 7. The stub only logs alert/card identifiers,
 * never user emails, matching the no-PII-in-logs rule from the POST-04 spec.
 *
 * **Deliberately does NOT call mark_alerts_triggered() while stubbed**
 * (2026-07-14 remediation Phase 7, Option B): stamping last_triggered_at for
 * an alert nobody was actually emailed for would consume its 24h debounce (or,
 * for the once-only hot_mover_enter kind, retire it permanently) with the user
 * never notified. Every currently-due alert therefore stays due and gets
 * logged again on each 10-min tick until real sending ships — at which point
 * mark_alerts_triggered should move to firing per-alert, only after that
 * alert's send succeeds (never in the current bulk-for-all-due-alerts shape).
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

type DueGradedAlert = {
  alert_id: string;
  user_id: string;
  pokemon_card_image_id: string;
  grading_company: string;
  grade: string;
  alert_kind: "graded_sold_above" | "graded_sold_below";
  threshold_cents: number;
  card_name: string;
  current_price_cents: number;
  sale_count: number;
};

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!authOk(req)) return json({ error: "Unauthorized" }, 401);

  const admin = serviceClient();

  const [soldResult, hotMoverResult, gradedResult] = await Promise.all([
    admin.rpc("due_sold_threshold_alerts"),
    admin.rpc("due_hot_mover_alerts"),
    admin.rpc("due_graded_sold_alerts"),
  ]);
  if (soldResult.error) {
    return json({ ok: false, error: soldResult.error.message }, 500);
  }
  if (hotMoverResult.error) {
    return json({ ok: false, error: hotMoverResult.error.message }, 500);
  }
  if (gradedResult.error) {
    return json({ ok: false, error: gradedResult.error.message }, 500);
  }

  const dueSoldAlerts = (soldResult.data ?? []) as DueSoldAlert[];
  const dueHotMoverAlerts = (hotMoverResult.data ?? []) as DueHotMoverAlert[];
  const dueGradedAlerts = (gradedResult.data ?? []) as DueGradedAlert[];
  if (
    dueSoldAlerts.length === 0 && dueHotMoverAlerts.length === 0 &&
    dueGradedAlerts.length === 0
  ) {
    return json({ ok: true, stub: true, logged: 0 });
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
  for (const alert of dueGradedAlerts) {
    console.log(
      `[alert-dispatcher] stub-send alert=${alert.alert_id} user=${alert.user_id} ` +
        `card=${alert.pokemon_card_image_id} grade=${alert.grading_company} ${alert.grade} ` +
        `${alert.alert_kind} threshold=${alert.threshold_cents} ` +
        `current=${alert.current_price_cents} sales=${alert.sale_count}`,
    );
  }

  const allAlertIds = [
    ...dueSoldAlerts.map((a) => a.alert_id),
    ...dueHotMoverAlerts.map((a) => a.alert_id),
    ...dueGradedAlerts.map((a) => a.alert_id),
  ];

  // Deliberately no mark_alerts_triggered() call while stubbed — see the file
  // doc comment above for why.
  return json({
    ok: true,
    stub: true,
    logged: allAlertIds.length,
    sold: dueSoldAlerts.length,
    hot_mover: dueHotMoverAlerts.length,
    graded: dueGradedAlerts.length,
  });
});
