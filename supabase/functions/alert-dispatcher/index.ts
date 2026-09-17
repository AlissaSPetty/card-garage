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
 * on price_changed_at).
 *
 * **Email delivery via Resend (2026-07-15, audit finding #3 / remediation
 * Phase 7 Option A):** when BOTH `RESEND_API_KEY` and `ALERT_EMAIL_FROM` are
 * set, due alerts are grouped per user (composeAlertEmail() in
 * _shared/listing/alert_email.ts — pure, Jest-tested), each user gets ONE
 * email per tick, and mark_alerts_triggered() is called **per user, only
 * after that user's send returned 2xx** — never in the old
 * bulk-for-all-due-alerts shape (see the Phase 7 Option B rationale: marking
 * an alert nobody was emailed for consumes its debounce unsent). A failed
 * send logs (user id only, never the address — POST-04 business rule 5) and
 * leaves that user's alerts unmarked, so the next 10-min tick retries them.
 *
 * Without the two env vars the dispatcher stays in the previous stub mode:
 * log identifiers only, mark nothing — the same inert-until-configured
 * pattern as POKEMONPRICETRACKER_API_KEY.
 *
 * Auth: x-cron-secret only, same pattern as the other cron-invoked functions.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { resolveAppUrl } from "../_shared/app_url.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";
import {
  bundleAlertIds,
  composeAlertEmail,
  type DueGradedAlert,
  type DueHotMoverAlert,
  type DueSoldAlert,
  groupAlertsByUser,
} from "../_shared/listing/alert_email.ts";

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

// Resend free tier allows ~2 requests/second — space sequential sends so a
// burst of due alerts across many users never trips the API limit.
const SEND_SPACING_MS = 600;

// This function runs every 10 min, so it samples the Supabase gateway most
// often of any cron target and occasionally catches a TRANSIENT failure that
// clears within a second: a "JWT issued at future" clock-skew rejection, or a
// 502/503 edge blip (measured ~5 clock-skew + a handful of 502/503 per week,
// 2026-08 — see cron_http_errors). The three due-alert selectors below are
// idempotent reads, so a single retry after a short delay absorbs the blip
// instead of dropping the whole tick's alerts until the next run (no alert is
// lost — mark_alerts_triggered() only marks after a 2xx send — but a skipped
// tick still delays delivery ~10 min). A persistent error still surfaces on
// the second attempt. Deliberately scoped to these reads; the later writes are
// left un-retried.
const RPC_RETRY_DELAY_MS = 750;

async function rpcWithRetry<R extends { error: { message: string } | null }>(
  run: () => PromiseLike<R>,
): Promise<R> {
  const first = await run();
  if (!first.error) return first;
  await new Promise((resolve) => setTimeout(resolve, RPC_RETRY_DELAY_MS));
  return await run();
}

async function sendViaResend(
  apiKey: string,
  from: string,
  to: string,
  subject: string,
  text: string,
  html: string,
): Promise<{ ok: boolean; status: number; detail: string }> {
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to: [to], subject, text, html }),
  });
  const detail = resp.ok ? "" : (await resp.text()).slice(0, 300);
  return { ok: resp.ok, status: resp.status, detail };
}

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!authOk(req)) return json({ error: "Unauthorized" }, 401);

  const admin = serviceClient();

  const [soldResult, hotMoverResult, gradedResult] = await Promise.all([
    rpcWithRetry(() => admin.rpc("due_sold_threshold_alerts")),
    rpcWithRetry(() => admin.rpc("due_hot_mover_alerts")),
    rpcWithRetry(() => admin.rpc("due_graded_sold_alerts")),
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
  const dueTotal = dueSoldAlerts.length + dueHotMoverAlerts.length +
    dueGradedAlerts.length;
  if (dueTotal === 0) {
    return json({ ok: true, mode: "none", due: 0 });
  }

  const resendKey = Deno.env.get("RESEND_API_KEY")?.trim();
  const fromAddress = Deno.env.get("ALERT_EMAIL_FROM")?.trim();

  if (!resendKey || !fromAddress) {
    // Stub mode — no provider configured. Log identifiers only (never the
    // recipient's email address) and deliberately do NOT mark alerts
    // triggered: stamping last_triggered_at for an alert nobody was emailed
    // for would consume its 24h debounce unsent.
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
    return json({ ok: true, mode: "stub", due: dueTotal, logged: dueTotal });
  }

  // Delivery mode — one email per user per tick.
  const byUser = groupAlertsByUser(
    dueSoldAlerts,
    dueHotMoverAlerts,
    dueGradedAlerts,
  );

  const userIds = [...byUser.keys()];
  const { data: profileRows, error: profileErr } = await admin
    .from("profiles")
    .select("id, email, notif_price_alerts")
    .in("id", userIds);
  if (profileErr) {
    return json({ ok: false, error: profileErr.message }, 500);
  }
  const emailByUser = new Map<string, string>(
    (profileRows ?? [])
      .filter((r): r is { id: string; email: string; notif_price_alerts: boolean } =>
        typeof r.email === "string" && r.email.length > 0
      )
      .map((r) => [r.id, r.email]),
  );
  // Notification opt-out (/settings): a user who turned price-alert emails off
  // still has their thresholds evaluated, but is skipped for delivery. The
  // alerts stay unmarked so re-enabling resumes delivery on the next crossing.
  const optedOut = new Set<string>(
    (profileRows ?? [])
      .filter((r) => r.notif_price_alerts === false)
      .map((r) => r.id),
  );

  const appUrl = resolveAppUrl() ?? "";

  let sent = 0;
  let failed = 0;
  let marked = 0;
  let skippedNoEmail = 0;
  let skippedOptedOut = 0;
  let first = true;

  for (const [userId, bundle] of byUser) {
    if (optedOut.has(userId)) {
      skippedOptedOut += 1;
      continue;
    }
    const to = emailByUser.get(userId);
    if (!to) {
      // profiles.email is set by handle_new_user for every sign-up path, so
      // this indicates a data problem worth a loud log; the alerts stay
      // unmarked (equivalent to stub mode for this user).
      console.error(`[alert-dispatcher] no profile email for user=${userId}`);
      skippedNoEmail += 1;
      continue;
    }

    if (!first) await new Promise((r) => setTimeout(r, SEND_SPACING_MS));
    first = false;

    const { subject, text, html } = composeAlertEmail(bundle, appUrl);
    let sendOk = false;
    try {
      const result = await sendViaResend(
        resendKey,
        fromAddress,
        to,
        subject,
        text,
        html,
      );
      sendOk = result.ok;
      if (!result.ok) {
        console.error(
          `[alert-dispatcher] resend send failed user=${userId} status=${result.status} ${result.detail}`,
        );
      }
    } catch (e) {
      console.error(
        `[alert-dispatcher] resend send threw user=${userId}: ${
          (e as Error).message
        }`,
      );
    }

    if (!sendOk) {
      failed += 1;
      continue; // unmarked — retried next tick
    }
    sent += 1;

    // Mark ONLY this user's alerts, only after their send succeeded.
    const ids = bundleAlertIds(bundle);
    const { error: markErr } = await admin.rpc("mark_alerts_triggered", {
      p_alert_ids: ids,
    });
    if (markErr) {
      // Email went out but the debounce stamp failed — the user may get a
      // duplicate next tick. Log it; duplicates are preferable to silence.
      console.error(
        `[alert-dispatcher] mark_alerts_triggered failed user=${userId}: ${markErr.message}`,
      );
    } else {
      marked += ids.length;
    }
  }

  return json({
    ok: true,
    mode: "resend",
    due: dueTotal,
    users: byUser.size,
    sent,
    failed,
    skipped_no_email: skippedNoEmail,
    skipped_opted_out: skippedOptedOut,
    marked,
  });
});
