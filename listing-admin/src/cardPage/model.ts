import { isGraded, lotKind, type CopyKind } from "../addCard/copies";
import type { CollectionLot } from "../useCollectionLots";
import {
  inPriceDiscoveryWindow,
  LAUNCH_WEEK_LAST_DAY,
  PRICE_DISCOVERY_SEALED_DAYS,
  PRICE_DISCOVERY_SINGLES_DAYS,
  priceDiscoveryDay,
  priceDiscoveryPhase,
  soldHeadlineFor,
} from "../priceDiscovery";
import { acquisitionValueCents, sinceAddedPct } from "../lotValueAtAdd";
import {
  corroborationBaseline,
  isAskingSource,
  isRealSoldSource,
  soldCompCorroboration,
  soldCompFlaggedForFinish,
  soldTrustFor,
  THIN_SAMPLE_MIN,
  uncorroboratedDemotes,
  type SoldCompBaselineCard,
} from "../soldCompSource";
import { timeAgo } from "../timeAgo";

/** Pure rules behind the card page's words. No React, no Supabase. */

/** "$88.03", "$3,300": cents only when there are some. */
export function price(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  });
}

export function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
}

/** "Nov 6", with the year when it isn't this one. Release dates are plain days. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: y === now.getFullYear() ? undefined : "numeric",
  });
}

/** For "Last checked": today, or how long ago. */
export function checkedLabel(iso: string, now: Date = new Date()): string {
  return new Date(iso).toDateString() === now.toDateString() ? "Today" : timeAgo(iso);
}

export type SoldCompRow = {
  card_type: string;
  average_price_cents: number | null;
  /** NULL = the source publishes no count (PriceCharting); 0 = verified empty. */
  sample_size: number | null;
  updated_at: string;
  source: string | null;
  source_confidence: number | null;
  last_checked_at: string | null;
  min_price_cents: number | null;
  max_price_cents: number | null;
  most_recent_sold_price_cents: number | null;
  most_recent_sold_end_at: string | null;
  launch_week_included: boolean | null;
};

export type ConfidenceLevel = 1 | 2 | 3;
const LEVELS = { low: 1, medium: 2, high: 3 } as const;

/**
 * What the page may say about eBay for one version. `asking` is never a sale:
 * those figures come from live listings.
 */
export type SoldView =
  | { is: "unchecked" }
  | { is: "none"; checkedAt: string | null }
  | { is: "asking"; cents: number; checkedAt: string | null }
  | {
      is: "sold";
      cents: number;
      averageCents: number;
      /** The newest sale leads while a new release settles. */
      lastSale: boolean;
      settling: boolean;
      /** Too far from TCGplayer to lead with or to set off alerts. */
      off: boolean;
      below: boolean;
      level: ConfidenceLevel;
      count: number | null;
      checkedAt: string;
    };

export function soldView(
  row: SoldCompRow | undefined,
  finish: string,
  card: SoldCompBaselineCard,
  sealed: boolean,
): SoldView {
  if (!row) return { is: "unchecked" };
  const checkedAt = row.last_checked_at ?? row.updated_at ?? null;
  const average = row.average_price_cents;
  if (average == null || row.sample_size === 0) return { is: "none", checkedAt };
  if (isAskingSource(row.source)) return { is: "asking", cents: average, checkedAt };
  const phase = priceDiscoveryPhase(card.set_release_date, sealed);
  const headline = soldHeadlineFor(row, phase);
  const { marketCents } = corroborationBaseline(finish, card);
  const off =
    soldCompFlaggedForFinish(average, finish, card, { source: row.source, sampleSize: row.sample_size }) ||
    (soldCompCorroboration(average, finish, card) === "uncorroborated" && uncorroboratedDemotes(row.source));
  return {
    is: "sold",
    cents: headline.kind === "last_sale" ? headline.cents : average,
    averageCents: average,
    lastSale: headline.kind === "last_sale",
    settling: inPriceDiscoveryWindow(phase),
    off,
    below: average < (marketCents ?? card.tcgplayer_price_cents ?? 0),
    level: LEVELS[soldTrustFor(row, finish, card).assessment.tier],
    count: row.sample_size,
    checkedAt,
  };
}

/** The reasons in the "why we trust a price" sheet, best first. */
export function trustReasons(
  row: SoldCompRow,
  finish: string,
  card: SoldCompBaselineCard,
): { title: string; sub: string }[] {
  const out: { title: string; sub: string }[] = [];
  const n = row.sample_size;
  const few = n != null && n > 0 && n < THIN_SAMPLE_MIN;
  if (row.source === "pricecharting") {
    out.push({ title: "Real sales, from PriceCharting", sub: "They don’t say how many there were" });
  } else if (isRealSoldSource(row.source)) {
    out.push({
      title: n ? `${n} real eBay sale${n === 1 ? "" : "s"}` : "Real eBay sales",
      sub: few
        ? "Fewer than 3 counts as less sure"
        : row.source?.startsWith("pokemonpricetracker")
          ? "Counted by PokemonPriceTracker"
          : "Not asking prices",
    });
  } else {
    out.push({ title: "An older price", sub: "We didn’t save where it came from" });
  }
  out.push({
    title: `Updated ${timeAgo(row.updated_at)}`,
    sub: "Anything over 21 days old counts as less sure",
  });
  const { marketCents } = corroborationBaseline(finish, card);
  const match = soldCompCorroboration(row.average_price_cents, finish, card);
  if (marketCents != null && match !== "cant_tell") {
    out.push({
      title: {
        corroborated: "Close to TCGplayer",
        near: "A bit different from TCGplayer",
        uncorroborated: "Far from TCGplayer",
      }[match],
      sub: `They say ${price(marketCents)}`,
    });
  }
  if (soldTrustFor(row, finish, card).receipt.anyCondition) {
    out.push({ title: "Any condition", sub: "Sales of worn and mint copies are mixed together" });
  }
  if (row.launch_week_included === true) {
    out.push({ title: "Includes release week", sub: "Early sales often run high" });
  }
  return out;
}

/** "$25 less than it’s been selling for": a listing against real sales, else TCGplayer. */
export function listingCompare(
  askCents: number,
  sold: SoldView | undefined,
  tcgCents: number | null,
): string {
  const real = sold?.is === "sold" && !sold.off ? sold.cents : null;
  const base = real ?? tcgCents;
  if (base == null) return "No recent sales to compare";
  const diff = askCents - base;
  const than = real != null ? "it’s been selling for" : "TCGplayer’s price";
  if (Math.abs(diff) < 50) return real != null ? "About what it’s been selling for" : "About TCGplayer’s price";
  const amount = Math.abs(diff) >= 500 ? Math.round(Math.abs(diff) / 100) * 100 : Math.abs(diff);
  return `${price(amount)} ${diff < 0 ? "less" : "more"} than ${than}`;
}

/** The note on a new release: "Day 53 of 60". Null once prices have settled. */
export function settlingNote(
  releaseDate: string | null | undefined,
  sealed: boolean,
): { title: string; body: string } | null {
  const phase = priceDiscoveryPhase(releaseDate, sealed);
  const day = priceDiscoveryDay(releaseDate);
  if (!inPriceDiscoveryWindow(phase) || day == null) return null;
  if (phase === "presale") {
    return {
      title: "Not out yet",
      body: "This is a presale price. Prices usually move once people have it in hand.",
    };
  }
  const days = sealed ? PRICE_DISCOVERY_SEALED_DAYS : PRICE_DISCOVERY_SINGLES_DAYS;
  return {
    title: day === 0 ? "Out today" : `Day ${day} of ${days}`,
    body: sealed
      ? "Box prices jump around at first. We show the latest price and the latest sale. This goes away after 45 days."
      : "New cards jump around while people open packs. We show the latest price and the latest sale until it calms down.",
  };
}

/** "$393.50 then, $243.99 now", down 38%. */
export function sinceRelease(
  thenCents: number | null | undefined,
  nowCents: number | null,
  releaseDate: string | null | undefined,
): { label: string; percent: number; words: string } | null {
  const day = priceDiscoveryDay(releaseDate);
  if (day == null || day < 1 || !thenCents || nowCents == null) return null;
  return {
    label: day <= LAUNCH_WEEK_LAST_DAY ? "Since release" : "Since release week",
    percent: Math.round(((nowCents - thenCents) / thenCents) * 100),
    words: `${price(thenCents)} then, ${price(nowCents)} now`,
  };
}

/** "Presale" or "Release week" on a sale, judged by the day it sold. */
export function saleTag(observedAt: string, releaseDate: string | null | undefined): string | null {
  const day = priceDiscoveryDay(releaseDate, Date.parse(observedAt));
  if (day == null) return null;
  return day < 0 ? "Presale" : day <= LAUNCH_WEEK_LAST_DAY ? "Release week" : null;
}

/**
 * What was paid and what those same copies are worth, so the two compare.
 * Copies we can't value are left out of both once at least one can be.
 */
export function paidSummary(
  lots: readonly CollectionLot[],
  unitCents: (kind: CopyKind) => number | null,
): { copies: number; paidCents: number; eachCents: number | null; worthCents: number | null } | null {
  const priced = lots.filter((l) => l.price_cents != null);
  if (priced.length === 0) return null;
  const valued = priced.filter((l) => unitCents(lotKind(l)) != null);
  const used = valued.length > 0 ? valued : priced;
  const paidCents = used.reduce((s, l) => s + l.price_cents! * l.quantity, 0);
  return {
    copies: used.reduce((s, l) => s + l.quantity, 0),
    paidCents,
    eachCents: used.every((l) => l.price_cents === used[0].price_cents) ? used[0].price_cents : null,
    worthCents:
      valued.length > 0
        ? valued.reduce((s, l) => s + unitCents(lotKind(l))! * l.quantity, 0)
        : null,
  };
}

/** Change on one saved copy: since it was bought, else since it was added. */
export function lotChangePct(lot: CollectionLot, unit: number | null): number | null {
  if (lot.price_cents != null) {
    if (unit == null || lot.price_cents <= 0) return null;
    return ((unit - lot.price_cents) / lot.price_cents) * 100;
  }
  return sinceAddedPct(acquisitionValueCents(lot), unit);
}

/** Copies owned beyond the saved rows (older quick adds, shared binders). */
export function unsavedCount(lots: readonly CollectionLot[], kind: CopyKind, owned: number): number {
  const saved = lots
    .filter((l) => {
      const k = lotKind(l);
      return isGraded(kind)
        ? isGraded(k) && k.company === kind.company && k.grade === kind.grade
        : !isGraded(k) && k.finish === kind.finish;
    })
    .reduce((s, l) => s + l.quantity, 0);
  return Math.max(0, owned - saved);
}
