/**
 * alertsModel.ts — pure derivations for the rebuilt Price Alerts page.
 *
 * Everything here is data-in / data-out so it can be unit-tested without React
 * or Supabase. The page (`AlertsPage.tsx`) and its data hook (`useAlertsData`)
 * fetch the raw rows; this module joins them into the per-card `AlertRow` model
 * the tables render, and owns the chip/sparkline/suggestion logic.
 *
 * Design source: docs/design/price-alerts-handoff/Price Alerts Hi-fi.dc.html.
 * Two deviations from that hi-fi are forced by the current backend and are
 * called out where they live:
 *   1. No "triggered N×" count exists — the dispatcher only stamps
 *      `last_triggered_at` (migration 20260710000000). A chip's fired meta is a
 *      relative time ("fired 2h ago"), not a count.
 *   2. There is no per-item alert cap. A card can carry as many alerts as the
 *      user wants — several thresholds, both directions. The DB only forbids an
 *      EXACT duplicate (same finish + direction + threshold) via
 *      `uq_alert_subscriptions_sold`, surfaced by `friendlyAlertError`. The one
 *      account-level limit is the tier row-count trigger
 *      (`alert_subscription_cap_for_tier`); see `AlertsPage.tsx`.
 */

import type { AlertSubscription } from "../useAlerts";

export type Direction = "up" | "down" | "flat";

/** Raw card identity + current-price inputs, fetched by id from pokemon_card_images. */
export type AlertCardMeta = {
  id: string;
  name: string;
  cardNumber: string | null;
  cardSet: string | null;
  imageUrl: string | null;
  /** Current TCG price (card-level fallback when no sold comp exists). */
  tcgPriceCents: number | null;
  /** Per-finish 24h TCG price move; keyed by finish string. */
  deltaByFinish: Readonly<Record<string, number | null>>;
};

/** One market_sold_comps row (current sold average for a card+finish). */
export type AlertSoldComp = {
  cardId: string;
  cardType: string;
  averagePriceCents: number | null;
  sampleSize: number | null;
  source: string | null;
};

/** One card_price_history row (change-only point) for the sparkline + suggestions. */
export type AlertHistoryPoint = {
  cardId: string;
  cardType: string;
  series: string;
  priceCents: number | null;
  observedAt: string;
};

/** A single alert subscription rendered as a chip. */
export type AlertChip = {
  id: string;
  /** "up" = crosses above, "down" = crosses below, "hot" = Hot-24 entry. */
  side: "up" | "down" | "hot";
  glyph: string;
  word: string;
  thresholdCents: number | null;
  /** Non-null when the card has alerts on more than one finish/grade. */
  finishLabel: string | null;
  fired: boolean;
  lastTriggeredAt: string | null;
  cardType: string;
};

/** One row of a table — a card with all its alerts grouped. */
export type AlertRow = {
  cardId: string;
  name: string;
  subtitle: string;
  imageUrl: string | null;
  isSealed: boolean;
  /** Sold average for the primary finish, else any finish, else TCG price. */
  currentPriceCents: number | null;
  deltaCents: number | null;
  sampleSize: number | null;
  source: string | null;
  /**
   * Card-level TCG price — the baseline the "Price now" sold value's
   * plausibility is judged against so an implausible comp dims in the table
   * exactly as it does on the catalog tiles.
   */
  tcgBaselineCents: number | null;
  primaryFinish: string;
  chips: AlertChip[];
  /** Series values (oldest → newest) for the sparkline. */
  seriesValues: number[];
  hasUp: boolean;
  hasDown: boolean;
  lastTriggeredAt: string | null;
};

/**
 * A live BIN deal (from `market_deal_finder`) matched to an alerted card, so the
 * ALL tab can offer "Mark sold" on rows whose card currently has a deal listing.
 * An alert row alone carries no listing — this is what supplies the ebay item id
 * + BIN price the mark-sold call needs.
 */
export type AlertDeal = {
  cardId: string;
  cardType: string;
  ebayItemId: string | null;
  binPriceCents: number;
  /**
   * `market_deal_finder.headline_discount_pct` — measured against the lower of
   * the sold comp and the TCGplayer market, i.e. the same number DealCard's
   * badge shows, so "biggest discount" means the same thing on every surface.
   */
  discountPct: number;
};

/**
 * One alert row = one card, but a card can have deals on several finishes /
 * multiple listings. Keep the biggest-discount one per card as the row's
 * mark-sold target (a listing with an ebay item id wins a tie, since one with
 * none cannot be verified).
 */
export function bestDealByCard(deals: readonly AlertDeal[]): Map<string, AlertDeal> {
  const map = new Map<string, AlertDeal>();
  for (const d of deals) {
    const cur = map.get(d.cardId);
    if (cur == null) {
      map.set(d.cardId, d);
      continue;
    }
    const better =
      d.discountPct > cur.discountPct ||
      (d.discountPct === cur.discountPct && cur.ebayItemId == null && d.ebayItemId != null);
    if (better) map.set(d.cardId, d);
  }
  return map;
}

export type AlertFilter = "all" | "hit" | "armed";

const KNOWN_FINISHES = new Set(["Normal", "Holo", "Reverse Holo"]);

export function isSealedCardNumber(cardNumber: string | null | undefined): boolean {
  return cardNumber == null || cardNumber.trim() === "";
}

/** A subscription's directional side, folding graded_* onto up/down. */
export function alertSide(kind: AlertSubscription["alert_kind"]): "up" | "down" | "hot" {
  if (kind === "hot_mover_enter") return "hot";
  return kind.endsWith("_below") ? "down" : "up";
}

/** How far current price is from the threshold, as a signed % that is positive
 *  when the alert has NOT yet crossed (i.e. the distance still to travel).
 *  Null when there is no usable current price. */
export function pctAway(
  side: "up" | "down" | "hot",
  thresholdCents: number | null,
  currentCents: number | null,
): number | null {
  if (side === "hot" || thresholdCents == null || currentCents == null || currentCents <= 0) {
    return null;
  }
  const raw =
    side === "up"
      ? ((thresholdCents - currentCents) / currentCents) * 100
      : ((currentCents - thresholdCents) / currentCents) * 100;
  return Math.round(raw);
}

function finishShort(finish: string): string {
  if (finish === "Reverse Holo") return "Rev. Holo";
  return finish;
}

function chipLabelFor(alert: AlertSubscription): { finishLabel: string | null } {
  if (alert.grading_company != null) {
    return { finishLabel: `${alert.grading_company} ${alert.grade ?? ""}`.trim() };
  }
  return { finishLabel: finishShort(alert.card_type) };
}

/** Pick the finish most of a card's sold-threshold alerts use (for price + sparkline). */
function primaryFinishFor(alerts: AlertSubscription[]): string {
  const counts = new Map<string, number>();
  for (const a of alerts) {
    if (a.grading_company != null) continue; // graded has no finish price series
    if (!KNOWN_FINISHES.has(a.card_type)) continue;
    counts.set(a.card_type, (counts.get(a.card_type) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestN = 0;
  for (const [finish, n] of counts) {
    if (n > bestN) {
      best = finish;
      bestN = n;
    }
  }
  return best ?? "Normal";
}

/** Series values (oldest → newest) for a card+finish, preferring real sold points. */
export function seriesValuesFor(
  history: readonly AlertHistoryPoint[],
  cardId: string,
  finish: string,
): number[] {
  const rows = history
    .filter((h) => h.cardId === cardId && h.cardType === finish && h.priceCents != null)
    .sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  const sold = rows.filter((r) => r.series === "ebay_sold");
  const chosen = sold.length >= 2 ? sold : rows.filter((r) => r.series === "tcgplayer");
  return chosen.map((r) => r.priceCents as number);
}

/**
 * Join raw alerts + card meta + sold comps + history into per-card rows,
 * bucketed into singles and sealed. A card with alerts on several finishes
 * collapses to one row (like the collection's watchlist) with one chip per
 * subscription; the chip carries its own finish label when the card spans more
 * than one finish or grade.
 *
 * `extraCardIds` seeds rows for cards that carry no alert yet — the Wishlist
 * tab passes its watched-card ids so a watched-but-unalerted card still renders
 * a row (with an empty chip list, i.e. just the "+ ADD" affordance).
 */
export function buildAlertRows(
  alerts: readonly AlertSubscription[],
  cardMeta: ReadonlyMap<string, AlertCardMeta>,
  soldByKey: ReadonlyMap<string, AlertSoldComp>,
  history: readonly AlertHistoryPoint[],
  extraCardIds: readonly string[] = [],
): { singles: AlertRow[]; sealed: AlertRow[] } {
  const byCard = new Map<string, AlertSubscription[]>();
  for (const id of extraCardIds) {
    if (!byCard.has(id)) byCard.set(id, []);
  }
  for (const a of alerts) {
    const list = byCard.get(a.pokemon_card_image_id);
    if (list) list.push(a);
    else byCard.set(a.pokemon_card_image_id, [a]);
  }

  const singles: AlertRow[] = [];
  const sealed: AlertRow[] = [];

  for (const [cardId, cardAlerts] of byCard) {
    const meta = cardMeta.get(cardId);
    const primaryFinish = primaryFinishFor(cardAlerts);
    const distinctFinishes = new Set(
      cardAlerts.map((a) => (a.grading_company != null ? `g:${a.grading_company}${a.grade}` : a.card_type)),
    );
    const multiFinish = distinctFinishes.size > 1;

    const soldPrimary = soldByKey.get(`${cardId}::${primaryFinish}`);
    const soldAny = soldPrimary ?? findAnySold(soldByKey, cardId);
    const currentPriceCents =
      soldAny?.averagePriceCents ?? meta?.tcgPriceCents ?? null;
    const deltaCents = meta?.deltaByFinish[primaryFinish] ?? null;

    const chips: AlertChip[] = cardAlerts
      .map((a) => {
        const side = alertSide(a.alert_kind);
        const { finishLabel } = chipLabelFor(a);
        return {
          id: a.id,
          side,
          glyph: side === "up" ? "↑" : side === "down" ? "↓" : "★",
          word: side === "up" ? "ABOVE" : side === "down" ? "BELOW" : "HOT 24",
          thresholdCents: a.threshold_cents,
          finishLabel: multiFinish || a.grading_company != null ? finishLabel : null,
          fired: a.last_triggered_at != null,
          lastTriggeredAt: a.last_triggered_at,
          cardType: a.card_type,
        };
      })
      .sort((a, b) => sideOrder(a.side) - sideOrder(b.side));

    let lastTriggeredAt: string | null = null;
    for (const a of cardAlerts) {
      if (a.last_triggered_at != null && (lastTriggeredAt == null || a.last_triggered_at > lastTriggeredAt)) {
        lastTriggeredAt = a.last_triggered_at;
      }
    }

    const row: AlertRow = {
      cardId,
      name: meta?.name ?? "Card",
      subtitle: [meta?.cardNumber, meta?.cardSet].filter(Boolean).join(" · ") || "—",
      imageUrl: meta?.imageUrl ?? null,
      isSealed: isSealedCardNumber(meta?.cardNumber),
      currentPriceCents,
      deltaCents,
      sampleSize: soldAny?.sampleSize ?? null,
      source: soldAny?.source ?? null,
      tcgBaselineCents: meta?.tcgPriceCents ?? null,
      primaryFinish,
      chips,
      seriesValues: seriesValuesFor(history, cardId, primaryFinish),
      hasUp: chips.some((c) => c.side === "up"),
      hasDown: chips.some((c) => c.side === "down"),
      lastTriggeredAt,
    };

    (row.isSealed ? sealed : singles).push(row);
  }

  singles.sort(sortRows);
  sealed.sort(sortRows);
  return { singles, sealed };
}

function sideOrder(side: "up" | "down" | "hot"): number {
  return side === "up" ? 0 : side === "down" ? 1 : 2;
}

function findAnySold(
  soldByKey: ReadonlyMap<string, AlertSoldComp>,
  cardId: string,
): AlertSoldComp | undefined {
  for (const comp of soldByKey.values()) {
    if (comp.cardId === cardId && comp.averagePriceCents != null) return comp;
  }
  return undefined;
}

/** Recently-fired first (they need a decision), then by current value. */
function sortRows(a: AlertRow, b: AlertRow): number {
  if (a.lastTriggeredAt !== b.lastTriggeredAt) {
    if (a.lastTriggeredAt == null) return 1;
    if (b.lastTriggeredAt == null) return -1;
    return b.lastTriggeredAt.localeCompare(a.lastTriggeredAt);
  }
  return (b.currentPriceCents ?? 0) - (a.currentPriceCents ?? 0);
}

/**
 * Map a raw create-alert error to reader-friendly copy. A card can hold any
 * number of alerts, but the DB refuses an EXACT duplicate (same finish +
 * direction + threshold, `uq_alert_subscriptions_sold` / `_graded`); that comes
 * back as a Postgres unique-violation, which is meaningless to a user. The
 * tier-cap trigger's message is already friendly, so it passes through.
 */
export function friendlyAlertError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("duplicate key") || m.includes("unique constraint")) {
    return "You already have that exact alert on this card.";
  }
  return message;
}

export function rowMatchesFilter(row: AlertRow, filter: AlertFilter): boolean {
  if (filter === "all") return true;
  const anyFired = row.chips.some((c) => c.fired);
  return filter === "hit" ? anyFired : !anyFired;
}

export function rowMatchesQuery(row: AlertRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  return row.name.toLowerCase().includes(q) || row.subtitle.toLowerCase().includes(q);
}

/** Total alerts and how many have ever fired, across every row (for filter counts). */
export function alertCounts(rows: readonly AlertRow[]): { total: number; hit: number; armed: number } {
  let total = 0;
  let hit = 0;
  for (const row of rows) {
    for (const chip of row.chips) {
      total += 1;
      if (chip.fired) hit += 1;
    }
  }
  return { total, hit, armed: total - hit };
}

// ---------------------------------------------------------------------------
// Sparkline geometry (polyline points + threshold lines in one domain)
// ---------------------------------------------------------------------------

export type SparkGeometry = {
  points: string;
  direction: Direction;
  /** Y coordinates of each threshold line within the viewBox. */
  thresholdYs: number[];
  dotX: number;
  dotY: number;
};

/**
 * Scale a value series plus its threshold lines into one shared vertical domain
 * so the dashed threshold lines always land on-canvas relative to the trend —
 * the design's rule (§3.6 of the handoff). Returns null when there are too few
 * points to draw a line (an empty box would imply "flat", a different claim).
 */
export function buildSparkGeometry(
  values: readonly number[],
  thresholds: readonly number[],
  width = 150,
  height = 42,
  pad = 5,
): SparkGeometry | null {
  if (values.length < 2) return null;
  const finiteThresholds = thresholds.filter((t) => Number.isFinite(t));
  const all = values.concat(finiteThresholds);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const span = hi - lo || 1;
  const margin = span * 0.1;
  const dLo = lo - margin;
  const dSpan = span + margin * 2;
  const x = (i: number) => (i / (values.length - 1)) * width;
  const y = (v: number) => height - pad - ((v - dLo) / dSpan) * (height - 2 * pad);
  const points = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const first = values[0];
  const last = values[values.length - 1];
  const direction: Direction = last > first ? "up" : last < first ? "down" : "flat";
  return {
    points,
    direction,
    thresholdYs: finiteThresholds.map((t) => Number(y(t).toFixed(1))),
    dotX: Number(x(values.length - 1).toFixed(1)),
    dotY: Number(y(last).toFixed(1)),
  };
}

// ---------------------------------------------------------------------------
// Suggested prices for the editor / new-alert popover
// ---------------------------------------------------------------------------

export type PriceSuggestion = { label: string; cents: number };

/**
 * Suggested thresholds for a create/edit form, computed client-side (there is
 * no server suggestion endpoint). Market-derived ones come from the same 90-day
 * series the sparkline uses; cost-based ones are dropped when the user has no
 * logged cost basis for the card+finish, per the handoff (§9) — never show $0.
 */
export function priceSuggestions(
  side: "up" | "down",
  values: readonly number[],
  costBasisCents: number | null,
): PriceSuggestion[] {
  const out: PriceSuggestion[] = [];
  if (values.length > 0) {
    const last30 = values.slice(-30);
    if (side === "up") {
      out.push({ label: "90D HIGH", cents: Math.round(Math.max(...values)) });
      out.push({ label: "30D HIGH", cents: Math.round(Math.max(...last30)) });
    } else {
      out.push({ label: "90D LOW", cents: Math.round(Math.min(...values)) });
      out.push({ label: "30D LOW", cents: Math.round(Math.min(...last30)) });
    }
  }
  if (costBasisCents != null && costBasisCents > 0) {
    if (side === "up") out.push({ label: "2× PAID", cents: costBasisCents * 2 });
    else out.push({ label: "WHAT I PAID", cents: costBasisCents });
  }
  // De-dup identical values (90D and 30D high often coincide on a short series).
  const seen = new Set<number>();
  return out.filter((s) => (seen.has(s.cents) ? false : (seen.add(s.cents), true)));
}
