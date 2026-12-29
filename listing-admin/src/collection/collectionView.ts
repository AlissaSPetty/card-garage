import type { PortfolioLine } from "../usePortfolioValuation";
import { stripTrailingCardNumber } from "../catalogTile";
import { boxDisplayName } from "../setKinds";
import { LAUNCH_WEEK_LAST_DAY, addDaysToDayKey, releaseDayKey } from "../priceDiscovery";
import { isAskingSource } from "../soldCompSource";
import {
  confidenceBandFor,
  isGraded,
  rangeDays,
  sliceToRange,
  soldCompDrivesValue,
  type RangeKey,
  type ValuePoint,
} from "./collectionMetrics";

/** Pure maths and words behind the collection pages. No queries, no React. */

const DAY_MS = 86_400_000;

export type Kind = "all" | "cards" | "boxes";

export const RANGE_LABEL: Record<RangeKey, string> = {
  "30D": "30 days",
  "60D": "60 days",
  "90D": "90 days",
  "1Y": "1 year",
};

// --- Words ------------------------------------------------------------------

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

export type Counts = { cards: number; boxes: number };

export function countCopies(lines: readonly Pick<PortfolioLine, "isSealed" | "quantity">[]): Counts {
  let cards = 0;
  let boxes = 0;
  for (const l of lines) {
    if (l.isSealed) boxes += l.quantity;
    else cards += l.quantity;
  }
  return { cards, boxes };
}

/** "212 cards, 8 boxes and packs". */
export function countWords({ cards, boxes }: Counts): string {
  const parts: string[] = [];
  if (cards > 0 || boxes === 0) parts.push(plural(cards, "card"));
  if (boxes > 0) parts.push(plural(boxes, "box or pack", "boxes and packs"));
  return parts.join(", ");
}

/** "3 cards and 1 box", for a sentence. */
export function countSentence({ cards, boxes }: Counts): string {
  const parts: string[] = [];
  if (cards > 0) parts.push(plural(cards, "card"));
  if (boxes > 0) parts.push(plural(boxes, "box", "boxes"));
  return parts.join(" and ") || "0 cards";
}

/** `inSet`: under its set's heading a box doesn't repeat the set's name. */
export function lineName(line: PortfolioLine, inSet = false): string {
  return line.isSealed
    ? inSet
      ? boxDisplayName(line.name, line.cardSet)
      : line.name
    : stripTrailingCardNumber(line.name, line.cardNumber);
}

/** Version or grade: "Reverse Holo", "PSA 10". Boxes have none. */
export function lineVersion(line: PortfolioLine): string | null {
  return line.isSealed ? null : line.cardType;
}

/** Said next to a price that is not a settled market price. */
export function priceCaveat(line: PortfolioLine, now = Date.now()): string | null {
  if (line.unitValueCents == null) return null;
  if (isGraded(line) && line.valueBasis === "raw_estimate") return "Estimate, not graded price";
  const band = confidenceBandFor(line, now);
  if (band === "price-discovery") return "Still settling";
  if (band === "estimated") return restsOnAsking(line) ? "Asking price" : "Estimate";
  return null;
}

/** "Dec 17", with the year when it is not this one. Calendar days, never shifted by timezone. */
export function dayLabel(day: string | number, now = Date.now()): string {
  const iso = typeof day === "number" ? new Date(day).toISOString() : day;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  const thisYear = new Date(now).getUTCFullYear();
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: y === thisYear ? undefined : "numeric",
    timeZone: "UTC",
  });
}

/** "Today", "Yesterday", "Dec 17". */
export function addedLabel(day: string, now = Date.now()): string {
  const age = Math.floor(now / DAY_MS) - Math.floor(Date.parse(day.slice(0, 10)) / DAY_MS);
  if (age <= 0) return "Today";
  if (age === 1) return "Yesterday";
  return dayLabel(day, now);
}

// --- The value chart --------------------------------------------------------

export type ChartPoint = { at: number; cents: number };

/** Saved days in the range, then today's live total. */
export function chartSeries(
  history: readonly ValuePoint[],
  range: RangeKey,
  currentCents: number,
  now = Date.now(),
): ChartPoint[] {
  const today = new Date(now).toISOString().slice(0, 10);
  const saved = sliceToRange(history, range, now)
    .filter((p) => p.date < today)
    .map((p) => ({ at: Date.parse(p.date), cents: p.totalCents }));
  return [...saved, { at: Date.parse(today), cents: currentCents }];
}

export type RangeChange = {
  cents: number;
  percent: number | null;
  /** "in 30 days", or "since Oct 12" when we have less than the range. */
  after: string;
};

/** Null when there is no earlier day to compare with. */
export function rangeChange(
  series: readonly ChartPoint[],
  range: RangeKey,
  now = Date.now(),
): RangeChange | null {
  if (series.length < 2) return null;
  const first = series[0]!;
  const last = series[series.length - 1]!;
  const cents = last.cents - first.cents;
  // A missed day or two at the start is still "in 30 days".
  const short = first.at > now - (rangeDays(range) - 3) * DAY_MS;
  return {
    cents,
    percent: first.cents > 0 ? (cents / first.cents) * 100 : null,
    after: short ? `since ${dayLabel(first.at, now)}` : `in ${RANGE_LABEL[range]}`,
  };
}

/** Round axis steps around the values. Not from zero, so the shape can be read. */
export function axisTicks(values: readonly number[], count = 3): number[] {
  if (values.length === 0) return [];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const raw = (hi - lo || Math.max(hi * 0.1, 100)) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(100, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!);
  const out: number[] = [];
  let t = Math.floor(lo / step) * step;
  while (t < hi || out.length === 0) {
    out.push(t);
    t += step;
  }
  out.push(t);
  return out;
}

export type Pin = { at: number; line: PortfolioLine };

/** Up to four things added in the range, the most valuable first, never on top of each other. */
export function addedPins(
  lines: readonly PortfolioLine[],
  startMs: number,
  endMs: number,
  max = 4,
): Pin[] {
  const gap = (endMs - startMs) * 0.12;
  const out: Pin[] = [];
  const all: Pin[] = [];
  for (const line of lines) {
    if (!line.imageUrl) continue;
    for (const lot of line.lots ?? []) {
      const at = lot.acquiredAt ? Date.parse(lot.acquiredAt.slice(0, 10)) : NaN;
      if (at > startMs && at <= endMs) all.push({ at, line });
    }
  }
  all.sort((a, b) => b.line.lineTotalCents - a.line.lineTotalCents);
  for (const pin of all) {
    if (out.length === max) break;
    if (out.every((p) => Math.abs(p.at - pin.at) >= gap)) out.push(pin);
  }
  return out.sort((a, b) => a.at - b.at);
}

// --- Price change of one holding --------------------------------------------

export type PriceSeriesName = "tcgplayer" | "ebay_sold" | "graded_sold";

/** The price history that moves this holding's value. */
export function drivingSeries(line: PortfolioLine): PriceSeriesName | null {
  if (isGraded(line)) return line.valueBasis === "graded" ? "graded_sold" : null;
  if (soldCompDrivesValue(line)) return "ebay_sold";
  return line.tcgUnitCents == null ? null : "tcgplayer";
}

export type HoldingChange = {
  cents: number;
  percent: number | null;
  /** Set when every copy is measured from later than the start of the range. */
  since: { at: number; added: boolean } | null;
  values: number[];
};

/** Where each copy starts counting: the range start, or the day it was added. */
function startsFor(line: PortfolioLine, startMs: number) {
  let left = line.quantity;
  const out: { units: number; at: number; added: boolean }[] = [];
  const lots = [...(line.lots ?? [])].sort((a, b) =>
    (b.acquiredAt ?? "").localeCompare(a.acquiredAt ?? ""),
  );
  for (const lot of lots) {
    const units = Math.min(left, lot.quantity);
    if (units <= 0) break;
    left -= units;
    const at = lot.acquiredAt ? Date.parse(lot.acquiredAt.slice(0, 10)) : NaN;
    out.push(at > startMs ? { units, at, added: true } : { units, at: startMs, added: false });
  }
  if (left > 0) out.push({ units: left, at: startMs, added: false });
  return out;
}

/**
 * How much a holding's price moved since the range began, or since each copy was
 * added. Launch-week prices are skipped: they fall for everyone and say nothing.
 * Null when there is no price to compare with.
 */
export function holdingChange(
  line: PortfolioLine,
  points: readonly ChartPoint[],
  startMs: number,
): HoldingChange | null {
  const last = points[points.length - 1];
  if (!last) return null;
  const releaseDay = isGraded(line) ? null : releaseDayKey(line.setReleaseDate);
  const settledFrom = releaseDay
    ? Date.parse(addDaysToDayKey(releaseDay, LAUNCH_WEEK_LAST_DAY + 1))
    : 0;
  let cents = 0;
  let base = 0;
  let earliest: { at: number; added: boolean } | null = null;
  for (const s of startsFor(line, startMs)) {
    const from = Math.max(s.at, settledFrom);
    const upTo = from + DAY_MS;
    let first: ChartPoint | undefined;
    for (const p of points) {
      if (p.at < settledFrom) continue;
      if (p.at < upTo) first = p;
      else {
        first ??= p;
        break;
      }
    }
    if (!first) return null;
    const late = first.at > from + 3 * DAY_MS || from > s.at;
    // A single price seen after the start is not a change of zero.
    if (late && first === last) return null;
    const at = late ? Math.max(first.at, from) : s.at;
    cents += (last.cents - first.cents) * s.units;
    base += first.cents * s.units;
    if (!earliest || at < earliest.at) earliest = { at, added: s.added && !late };
  }
  if (!earliest) return null;
  const shown = points.filter((p) => p.at >= earliest.at - DAY_MS);
  return {
    cents,
    percent: base > 0 ? (cents / base) * 100 : null,
    since: earliest.at > startMs ? earliest : null,
    values: shown.map((p) => p.cents),
  };
}

// --- What the value is made of ----------------------------------------------

export type ValueBand = {
  key: string;
  name: string;
  cents: number;
  percent: number;
  /** Null unless every holding in the band has a change. */
  changeCents: number | null;
};

const BANDS: { key: string; name: string; test: (l: PortfolioLine) => boolean }[] = [
  { key: "top", name: "Cards over $1,000", test: (l) => !l.isSealed && (l.unitValueCents ?? 0) > 100_000 },
  {
    key: "mid",
    name: "Cards from $100 to $1,000",
    test: (l) => !l.isSealed && (l.unitValueCents ?? 0) >= 10_000 && (l.unitValueCents ?? 0) <= 100_000,
  },
  { key: "low", name: "Cards under $100", test: (l) => !l.isSealed && (l.unitValueCents ?? 0) < 10_000 },
  { key: "box", name: "Boxes and packs", test: (l) => l.isSealed },
];

export function valueBands(
  lines: readonly PortfolioLine[],
  changeOf?: (line: PortfolioLine) => HoldingChange | null | undefined,
): ValueBand[] {
  const total = lines.reduce((s, l) => s + l.lineTotalCents, 0);
  if (total <= 0) return [];
  return BANDS.flatMap(({ key, name, test }) => {
    const mine = lines.filter((l) => test(l) && l.lineTotalCents > 0);
    const cents = mine.reduce((s, l) => s + l.lineTotalCents, 0);
    if (cents === 0) return [];
    let changeCents: number | null = changeOf ? 0 : null;
    for (const l of mine) {
      const c = changeOf?.(l);
      changeCents = c == null || changeCents == null ? null : changeCents + c.cents;
    }
    return [{ key, name, cents, percent: (cents / total) * 100, changeCents }];
  }).sort((a, b) => b.cents - a.cents);
}

/** "65%", or "Under 1%" instead of a zero. */
export function percentWords(percent: number): string {
  return percent > 0 && percent < 1 ? "Under 1%" : `${Math.round(percent)}%`;
}

export type SetValue = { cardSet: string; series: string | null; cents: number; cards: number; boxes: number };

export function valueBySet(lines: readonly PortfolioLine[]): SetValue[] {
  const by = new Map<string, SetValue>();
  for (const l of lines) {
    if (!l.cardSet) continue;
    const s = by.get(l.cardSet) ?? { cardSet: l.cardSet, series: l.series, cents: 0, cards: 0, boxes: 0 };
    s.cents += l.lineTotalCents;
    if (l.isSealed) s.boxes += l.quantity;
    else s.cards += l.quantity;
    by.set(l.cardSet, s);
  }
  return [...by.values()].sort((a, b) => b.cents - a.cents);
}

// --- How sure is this total? ------------------------------------------------

export type SureKey = "sales" | "tcg" | "asking" | "estimate" | "settling" | "old";
export const SURE_LABEL: Record<SureKey, string> = {
  sales: "Real sales",
  tcg: "TCGplayer price",
  asking: "Asking price only",
  estimate: "Rough estimate",
  settling: "Still settling",
  old: "Older price",
};

function restsOnAsking(line: PortfolioLine): boolean {
  if (isGraded(line)) return false;
  if (soldCompDrivesValue(line)) return isAskingSource(line.soldTrust?.source);
  return line.tcgBasis === "low" || line.tcgBasis === "direct";
}

export function sureKey(line: PortfolioLine, now = Date.now()): SureKey {
  const band = confidenceBandFor(line, now);
  if (band === "real") return "sales";
  if (band === "market") return "tcg";
  if (band === "price-discovery") return "settling";
  if (band === "stale") return "old";
  return restsOnAsking(line) ? "asking" : "estimate";
}

export type SureRow = { key: SureKey; cents: number; percent: number };

export function sureRows(lines: readonly PortfolioLine[], now = Date.now()): SureRow[] {
  const by = new Map<SureKey, number>();
  let total = 0;
  for (const l of lines) {
    if (l.lineTotalCents <= 0) continue;
    const key = sureKey(l, now);
    by.set(key, (by.get(key) ?? 0) + l.lineTotalCents);
    total += l.lineTotalCents;
  }
  return (Object.keys(SURE_LABEL) as SureKey[]).flatMap((key) => {
    const cents = by.get(key);
    return cents ? [{ key, cents, percent: (cents / total) * 100 }] : [];
  });
}

/** One honest line above the bar. */
export function sureSummary(rows: readonly SureRow[]): string {
  const of = (k: SureKey) => rows.find((r) => r.key === k)?.percent ?? 0;
  if (of("sales") > 50) return "Most of it comes from real sales.";
  if (of("sales") + of("tcg") > 50) return "Most of it comes from real sales and TCGplayer prices.";
  return "Less than half of it comes from settled prices, so treat the total as a guide.";
}

// --- Shelves ----------------------------------------------------------------

/** When the newest copy of a holding came in. */
export function newestAdded(line: PortfolioLine): { day: string; sort: string } | null {
  let best: { day: string; sort: string } | null = null;
  for (const lot of line.lots ?? []) {
    const day = lot.acquiredAt ?? lot.createdAt;
    if (!day) continue;
    const sort = `${day.slice(0, 10)} ${lot.createdAt ?? ""}`;
    if (!best || sort > best.sort) best = { day: day.slice(0, 10), sort };
  }
  return best;
}

export function recentlyAdded(lines: readonly PortfolioLine[], limit = Infinity) {
  return lines
    .flatMap((line) => {
      const added = newestAdded(line);
      return added ? [{ line, ...added }] : [];
    })
    .sort((a, b) => b.sort.localeCompare(a.sort))
    .slice(0, limit);
}

export type EasySell = { line: PortfolioLine; sales: number };

/** Cards and boxes that sell at least five times a month, one row per card. */
export function easyToSell(
  lines: readonly PortfolioLine[],
  salesByCard: ReadonlyMap<string, number>,
  minSales: number,
): EasySell[] {
  const seen = new Set<string>();
  const out: EasySell[] = [];
  for (const line of lines) {
    // Sales are counted for ungraded copies.
    if (isGraded(line) || seen.has(line.cardId)) continue;
    seen.add(line.cardId);
    const sales = salesByCard.get(line.cardId) ?? 0;
    if (sales >= minSales) out.push({ line, sales });
  }
  return out.sort((a, b) => b.sales - a.sales);
}

/** "Kept 52 days", "Kept 2 years". */
export function keptWords(days: number): string {
  if (days < 1) return "today";
  if (days < 60) return plural(Math.round(days), "day");
  const months = Math.round(days / 30.44);
  if (months < 24) return plural(months, "month");
  return plural(Math.floor(months / 12), "year");
}

export function daysKept(acquiredAt: string | null | undefined, now = Date.now()): number | null {
  if (!acquiredAt) return null;
  const ms = Date.parse(acquiredAt);
  return Number.isFinite(ms) ? Math.max(0, Math.floor((now - ms) / DAY_MS)) : null;
}

export type BoxesPaid = {
  paidCents: number;
  worthCents: number;
  counted: number;
  owned: number;
  keptDays: number | null;
};

/** What you paid against today's value, only for the boxes with a price saved. */
export function boxesPaid(lines: readonly PortfolioLine[], now = Date.now()): BoxesPaid | null {
  let paidCents = 0;
  let worthCents = 0;
  let counted = 0;
  let owned = 0;
  let days = 0;
  let dated = 0;
  for (const l of lines) {
    if (!l.isSealed) continue;
    owned += l.quantity;
    if (l.unitValueCents == null) continue;
    let left = l.quantity;
    for (const lot of l.lots ?? []) {
      const units = lot.priceCents == null ? 0 : Math.min(left, lot.quantity);
      if (units === 0) continue;
      left -= units;
      counted += units;
      paidCents += units * lot.priceCents!;
      worthCents += units * l.unitValueCents;
      const kept = daysKept(lot.acquiredAt, now);
      if (kept != null) {
        days += kept * units;
        dated += units;
      }
    }
  }
  if (counted === 0) return null;
  return { paidCents, worthCents, counted, owned, keptDays: dated > 0 ? days / dated : null };
}
