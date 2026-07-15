/**
 * alert_email.ts — pure composer for alert-dispatcher notification emails.
 *
 * No Deno/Supabase deps so it is Jest-testable
 * (__tests__/listingPipeline/alertEmail.test.ts), matching the
 * browse_estimate_guard.ts / ppt_sold_guard.ts pattern. The dispatcher groups
 * due alerts by user and calls composeAlertEmail() once per user; delivery
 * (Resend) and mark_alerts_triggered() live in the dispatcher, not here.
 *
 * Copy rules: prices are formatted from cents, card names come from our own
 * catalog (already user-visible data), and NOTHING here should ever include
 * another user's data — the caller must pass a single user's alerts only.
 */

export type DueSoldAlert = {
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

export type DueHotMoverAlert = {
  alert_id: string;
  user_id: string;
  pokemon_card_image_id: string;
  card_name: string;
  entered_at: string;
};

export type DueGradedAlert = {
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

export type UserAlertBundle = {
  sold: DueSoldAlert[];
  hotMover: DueHotMoverAlert[];
  graded: DueGradedAlert[];
};

export type ComposedAlertEmail = {
  subject: string;
  text: string;
  html: string;
};

export function fmtCents(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function alertCount(bundle: UserAlertBundle): number {
  return bundle.sold.length + bundle.hotMover.length + bundle.graded.length;
}

function soldLine(a: DueSoldAlert): string {
  const dir = a.alert_kind === "sold_above" ? "above" : "below";
  return `${a.card_name} (${a.card_type}) sold ${dir} your ${
    fmtCents(a.threshold_cents)
  } threshold — recent eBay sold average ${
    fmtCents(a.average_price_cents)
  } (${a.sample_size} sale${a.sample_size === 1 ? "" : "s"})`;
}

function hotMoverLine(a: DueHotMoverAlert): string {
  return `${a.card_name} entered the Hot 24 price movers`;
}

function gradedLine(a: DueGradedAlert): string {
  const dir = a.alert_kind === "graded_sold_above" ? "above" : "below";
  return `${a.card_name} (${a.grading_company} ${a.grade}) sold ${dir} your ${
    fmtCents(a.threshold_cents)
  } threshold — current graded price ${fmtCents(a.current_price_cents)} (${
    a.sale_count
  } sale${a.sale_count === 1 ? "" : "s"})`;
}

/**
 * Builds one email for one user's currently-due alerts. `appUrl` (the
 * listing-admin origin) links each card line to its detail page; pass "" to
 * omit links in HTML (text always omits them beyond the footer).
 */
export function composeAlertEmail(
  bundle: UserAlertBundle,
  appUrl: string,
): ComposedAlertEmail {
  const n = alertCount(bundle);
  const subject = n === 1
    ? "1 price alert triggered — TCG Card Research"
    : `${n} price alerts triggered — TCG Card Research`;

  const lines: Array<{ text: string; cardId: string }> = [
    ...bundle.sold.map((a) => ({
      text: soldLine(a),
      cardId: a.pokemon_card_image_id,
    })),
    ...bundle.hotMover.map((a) => ({
      text: hotMoverLine(a),
      cardId: a.pokemon_card_image_id,
    })),
    ...bundle.graded.map((a) => ({
      text: gradedLine(a),
      cardId: a.pokemon_card_image_id,
    })),
  ];

  const base = appUrl.replace(/\/+$/, "");
  const footerText = base
    ? `\n\nManage your alerts: ${base}/alerts`
    : "";

  const text = `Your price alerts:\n\n${
    lines.map((l) => `• ${l.text}`).join("\n")
  }${footerText}\n`;

  const htmlItems = lines
    .map((l) => {
      const escaped = escapeHtml(l.text);
      return base
        ? `<li style="margin-bottom:8px"><a href="${base}/card/${
          encodeURIComponent(l.cardId)
        }">${escaped}</a></li>`
        : `<li style="margin-bottom:8px">${escaped}</li>`;
    })
    .join("");
  const htmlFooter = base
    ? `<p style="color:#666;font-size:13px"><a href="${base}/alerts">Manage your alerts</a></p>`
    : "";
  const html =
    `<div style="font-family:system-ui,sans-serif;max-width:600px"><h2 style="font-size:16px">Your price alerts</h2><ul style="padding-left:20px">${htmlItems}</ul>${htmlFooter}</div>`;

  return { subject, text, html };
}

/** Groups the dispatcher's three due-alert lists into per-user bundles. */
export function groupAlertsByUser(
  sold: DueSoldAlert[],
  hotMover: DueHotMoverAlert[],
  graded: DueGradedAlert[],
): Map<string, UserAlertBundle> {
  const byUser = new Map<string, UserAlertBundle>();
  const bundleFor = (userId: string): UserAlertBundle => {
    let b = byUser.get(userId);
    if (!b) {
      b = { sold: [], hotMover: [], graded: [] };
      byUser.set(userId, b);
    }
    return b;
  };
  for (const a of sold) bundleFor(a.user_id).sold.push(a);
  for (const a of hotMover) bundleFor(a.user_id).hotMover.push(a);
  for (const a of graded) bundleFor(a.user_id).graded.push(a);
  return byUser;
}

/** All alert ids in a bundle — the mark_alerts_triggered payload on send success. */
export function bundleAlertIds(bundle: UserAlertBundle): string[] {
  return [
    ...bundle.sold.map((a) => a.alert_id),
    ...bundle.hotMover.map((a) => a.alert_id),
    ...bundle.graded.map((a) => a.alert_id),
  ];
}
