import type { ReactNode } from "react";
import { Link, type To } from "react-router-dom";
import { cx } from "./cx";
import { IconChevronRight } from "./icons";

/**
 * One line of a list: optional picture, title and muted line on the left, value
 * and muted line on the right. With `to`, `href` or `onClick` the whole row is
 * the target and gets a chevron (unless something is on the right).
 */
export function ListRow({
  media,
  title,
  sub,
  right,
  rightSub,
  to,
  href,
  onClick,
  chevron,
}: {
  media?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
  rightSub?: ReactNode;
  to?: To;
  href?: string;
  onClick?: () => void;
  chevron?: boolean;
}) {
  const tappable = to != null || href != null || onClick != null;
  const showChevron = chevron ?? (tappable && right == null && rightSub == null);
  const inner = (
    <>
      {media != null && <span className="cx-row-media">{media}</span>}
      <span className="cx-row-main">
        <span className="cx-row-title">{title}</span>
        {sub != null && <span className="cx-row-sub">{sub}</span>}
      </span>
      {(right != null || rightSub != null) && (
        <span className="cx-row-right">
          {right != null && <span className="cx-row-title">{right}</span>}
          {rightSub != null && <span className="cx-row-sub">{rightSub}</span>}
        </span>
      )}
      {showChevron && <IconChevronRight size={22} strokeWidth={2} className="cx-row-chev" />}
    </>
  );
  const cls = cx("cx-row", tappable && "cx-row--tap");
  if (to != null) {
    return (
      <Link to={to} className={cls} onClick={onClick}>
        {inner}
      </Link>
    );
  }
  if (href != null) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={cls} onClick={onClick}>
        {inner}
      </a>
    );
  }
  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick}>
        {inner}
      </button>
    );
  }
  return <div className={cls}>{inner}</div>;
}

/** Progress bar. `label` is for screen readers; `left` and `right` are the visible text. */
export function Meter({
  value,
  max,
  label,
  left,
  right,
}: {
  value: number;
  max: number;
  label: string;
  /** Text above the bar: "74 of 141 collected". */
  left?: ReactNode;
  /** Muted text above the bar on the right: "67 to go". */
  right?: ReactNode;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className="cx-meter">
      {(left != null || right != null) && (
        <div className="cx-meter-text">
          <span>{left}</span>
          <span className="cx-meter-right">{right}</span>
        </div>
      )}
      <div
        className="cx-meter-bar"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(value, max)}
      >
        <i style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * For changes and rounded totals: whole dollars from $100 up, cents below that
 * ("$248", "$8.84"). A card's own price keeps its cents: use fmtCents.
 */
export function formatMoney(cents: number): string {
  const whole = Math.abs(cents) >= 10000 || cents % 100 === 0;
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

/**
 * "▲ up $248" in green, "▼ down $26.17" in muted text. Never red. Renders
 * nothing for null (no baseline) and "no change" for 0.
 */
export function Delta({
  cents,
  percent,
  after,
  short = false,
}: {
  cents: number | null | undefined;
  /** Adds "(47%)". Pass 47, not 0.47. */
  percent?: number | null;
  /** Words after the amount: "today", "in 30 days". */
  after?: string;
  /** Drops "up" / "down" on tight tiles; it is still read out. */
  short?: boolean;
}) {
  if (cents == null || Number.isNaN(cents)) return null;
  const tail = after ? ` ${after}` : "";
  if (cents === 0) return <span className="cx-delta cx-delta--down">no change{tail}</span>;
  const up = cents > 0;
  return (
    <span className={up ? "cx-delta cx-delta--up" : "cx-delta cx-delta--down"}>
      <span aria-hidden="true">{up ? "▲" : "▼"} </span>
      <span className={short ? "cx-sr" : undefined}>{up ? "up " : "down "}</span>
      {formatMoney(Math.abs(cents))}
      {percent != null && ` (${Math.round(Math.abs(percent))}%)`}
      {tail}
    </span>
  );
}

const CONFIDENCE = { 1: "Low confidence", 2: "Medium confidence", 3: "High confidence" } as const;

/** Three rising bars and "Medium confidence". With `onClick` it opens the reasons. */
export function ConfidenceBars({
  level,
  label,
  onClick,
}: {
  level: 1 | 2 | 3;
  label?: string;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <span className="cx-conf-bars" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <i key={n} className={n <= level ? "is-on" : undefined} />
        ))}
      </span>
      <span>{label ?? CONFIDENCE[level]}</span>
    </>
  );
  return onClick ? (
    <button type="button" className="cx-conf cx-conf--tap" aria-haspopup="dialog" onClick={onClick}>
      {inner}
    </button>
  ) : (
    <span className="cx-conf">{inner}</span>
  );
}
