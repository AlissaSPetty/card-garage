import type { CollectionLot } from "../useCollectionLots";

/** Which copies a count is about: one version, or one grade. */
export type CopyKind = { finish: string } | { company: string; grade: string };

export function isGraded(kind: CopyKind): kind is { company: string; grade: string } {
  return "company" in kind;
}

/** "Normal", "PSA 9". */
export function copyLabel(kind: CopyKind): string {
  return isGraded(kind) ? `${kind.company} ${kind.grade}` : kind.finish;
}

export function lotKind(lot: Pick<CollectionLot, "card_type" | "grading_company" | "grade">): CopyKind {
  return lot.grading_company != null && lot.grade != null
    ? { company: lot.grading_company, grade: lot.grade }
    : { finish: lot.card_type };
}

/** The saved rows for one version or grade, in the order given. */
export function lotsOfKind(lots: readonly CollectionLot[], kind: CopyKind): CollectionLot[] {
  return lots.filter((l) => copyLabel(lotKind(l)) === copyLabel(kind));
}

export type CopyToRemove =
  | { from: "count" }
  | { from: "lot"; lot: CollectionLot }
  /** Has a price saved: losing it needs a yes. */
  | { from: "ask"; lot: CollectionLot }
  | null;

/**
 * Which copy a tap on "−" takes away. Copies with nothing saved go first, then
 * the newest without a price. `lots` are newest first; `owned` is the count,
 * which can be higher than the saved rows.
 */
export function pickCopyToRemove(
  lots: readonly CollectionLot[],
  owned: number,
  kind: CopyKind,
): CopyToRemove {
  if (owned <= 0) return null;
  const mine = lotsOfKind(lots, kind);
  const saved = mine.reduce((n, l) => n + l.quantity, 0);
  if (owned > saved) return { from: "count" };
  const plain = mine.find((l) => l.price_cents == null);
  if (plain) return { from: "lot", lot: plain };
  return mine[0] ? { from: "ask", lot: mine[0] } : null;
}

/** "Mar 3, 2025". Built from the parts: `new Date("2025-03-03")` is the day before in the US. */
export function fmtDay(day: string): string {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** "$60", "$59.99": what someone typed, never rounded. */
export function fmtPaid(cents: number): string {
  const digits = cents % 100 === 0 ? 0 : 2;
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/** Today where the person is, for a date box. */
export function localToday(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/**
 * The date to save. An untouched "today" is sent as the server's (UTC) today:
 * the value-when-added is stamped with that date, and an earlier date would
 * read as "added later" and hide the change since then.
 */
export function dayToSave(picked: string, now: Date = new Date()): string {
  const utcToday = now.toISOString().slice(0, 10);
  return !picked || picked === localToday(now) ? utcToday : picked;
}
