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
  /**
   * NULL when the comp's source publishes no sale count (PriceCharting returns
   * a bare current aggregate — market_sold_comps.sample_size, 20261050000000).
   * The "(N sales)" clause is omitted entirely in that case; never print a 0.
   */
  sample_size: number | null;
  /**
   * market_sold_comps.source backing the value. due_sold_threshold_alerts()
   * only ever emits a REAL sold source (20261021000000 gates on
   * is_real_sold_source), so this is one of observed / finding_api /
   * marketplace_insights (our own or legacy eBay sold data) or
   * pokemonpricetracker[_history] / pricecharting (third-party aggregates) —
   * used only to word the line honestly. Null-tolerant for defence in depth.
   */
  source: string | null;
  /**
   * market_sold_comps.last_checked_at (coalesced with updated_at) for the comp
   * that triggered this alert — surfaces "Comp as of [date]" in the email.
   * Optional: requires due_sold_threshold_alerts() to expose the column
   * (add `coalesce(msc.last_checked_at, msc.updated_at) as comp_last_checked_at`
   * to that DB function's SELECT). Absent = omit the date clause silently.
   */
  comp_last_checked_at?: string | null;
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

/**
 * The "recent sold average" clause, worded by source so an aggregate is never
 * misattributed. Mirrors soldMetaDescriptionPhrase() in
 * listing-admin/src/soldCompSource.ts (the public-page equivalent): our own
 * observed sales and the legacy real-sold APIs are eBay sold data we hold;
 * PokemonPriceTracker is a third-party aggregate and is named as such. The
 * evaluator (due_sold_threshold_alerts, 20261021000000) only fires on real sold
 * sources, so browse_estimate/asking never reaches here; an unexpected/null
 * source degrades to a plain "recent sold average" that claims no provenance.
 */
function soldAverageClause(
  source: string | null,
  priceCents: number,
  sampleSize: number | null,
): string {
  const price = fmtCents(priceCents);
  // A source that publishes no count (PriceCharting) gets no count clause —
  // printing "(0 sales)" or "(1 sale)" under a real price would invent evidence.
  const n = sampleSize == null
    ? ""
    : ` (${sampleSize} sale${sampleSize === 1 ? "" : "s"})`;
  switch (source) {
    case "observed":
    case "finding_api":
    case "marketplace_insights":
      return `recent eBay sold average ${price}${n}`;
    case "pokemonpricetracker":
    case "pokemonpricetracker_history":
      return `recent sold average ${price} via PokemonPriceTracker${n}`;
    case "pricecharting":
      return `recent sold average ${price} via PriceCharting${n}`;
    default:
      return `recent sold average ${price}${n}`;
  }
}

/** Formats an ISO date string as "Mon D, YYYY" (locale-stable). */
function fmtCompDate(isoStr: string): string {
  try {
    return new Date(isoStr).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return isoStr.slice(0, 10);
  }
}

function soldLine(a: DueSoldAlert): string {
  const dir = a.alert_kind === "sold_above" ? "above" : "below";
  // TODO: "before/after price" (Price: was $X, now $Y) requires the previous
  // comp value in the alert — needs due_sold_threshold_alerts() to expose a
  // prior_price_cents column (e.g. via a snapshot diff or a stored prev value).
  // current a.average_price_cents is the "now"; dispatcher has no "was" yet.
  const compDate = a.comp_last_checked_at
    ? ` · Comp as of ${fmtCompDate(a.comp_last_checked_at)}`
    : "";
  return `${a.card_name} (${a.card_type}) sold ${dir} your ${
    fmtCents(a.threshold_cents)
  } threshold — ${soldAverageClause(a.source, a.average_price_cents, a.sample_size)}${compDate}`;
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
 * listing-admin origin) links each card name to its detail page and appends a
 * "see card: [url]" suffix in plain text; pass "" to omit links in both.
 */
export function composeAlertEmail(
  bundle: UserAlertBundle,
  appUrl: string,
): ComposedAlertEmail {
  const n = alertCount(bundle);
  const subject = n === 1
    ? "1 price alert triggered — TCG Card Research"
    : `${n} price alerts triggered — TCG Card Research`;

  const lines: Array<{ text: string; cardId: string; cardName: string }> = [
    ...bundle.sold.map((a) => ({
      text: soldLine(a),
      cardId: a.pokemon_card_image_id,
      cardName: a.card_name,
    })),
    ...bundle.hotMover.map((a) => ({
      text: hotMoverLine(a),
      cardId: a.pokemon_card_image_id,
      cardName: a.card_name,
    })),
    ...bundle.graded.map((a) => ({
      text: gradedLine(a),
      cardId: a.pokemon_card_image_id,
      cardName: a.card_name,
    })),
  ];

  const base = appUrl.replace(/\/+$/, "");
  const footerText = base
    ? `\n\nManage your alerts: ${base}/alerts`
    : "";

  // Plain text: append "— see card: [url]" per line when appUrl is set.
  const text = `Your price alerts:\n\n${
    lines
      .map((l) => {
        const cardUrl = base
          ? `${base}/card/${encodeURIComponent(l.cardId)}`
          : "";
        const cardLink = cardUrl ? ` — see card: ${cardUrl}` : "";
        return `• ${l.text}${cardLink}`;
      })
      .join("\n")
  }${footerText}\n`;

  // HTML: link the card name only (not the whole sentence), so the alert
  // copy remains readable inline. The rest of the line follows unlinked.
  const htmlItems = lines
    .map((l) => {
      const cardUrl = base
        ? `${base}/card/${encodeURIComponent(l.cardId)}`
        : "";
      const nameEscaped = escapeHtml(l.cardName);
      const restEscaped = escapeHtml(l.text.slice(l.cardName.length));
      const nameHtml = cardUrl
        ? `<a href="${cardUrl}">${nameEscaped}</a>`
        : nameEscaped;
      return `<li style="margin-bottom:8px">${nameHtml}${restEscaped}</li>`;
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
