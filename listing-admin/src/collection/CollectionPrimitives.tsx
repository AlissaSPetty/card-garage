import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import CardImage from "../CardImage";
import PaidLock from "../ui/PaidLock";
import { RollingCount } from "../ui/RollingCount";
import { directionOf, type Direction } from "./collectionMetrics";

/**
 * CollectionPrimitives.tsx — the small, repeated pieces of the `/collection`
 * Ledger design: card art, sparklines, the trust glyph, progress bars,
 * segmented toggles, section shells and the VIEW ALL expander.
 *
 * Kept together because they are individually tiny and always used in
 * combination; splitting them across nine files would cost more to navigate
 * than it saves. Anything that grows its own state or data lives in its own
 * module file instead.
 *
 * All styling is class-based against the `cg-cd-*` block in styles.css so the
 * page themes in both light and dark — the design bundle's palette is
 * dark-only, and hardcoding it here would break light mode.
 */

// ---------------------------------------------------------------------------
// Card art
// ---------------------------------------------------------------------------

export type ArtSize = "xs" | "sm" | "md";

/**
 * Card thumbnail at a fixed 5:7 portrait ratio (the design's rule — never
 * stretch card art to another aspect). Falls back to the app's shared
 * deterministic gradient + initial, so the same card always renders the same
 * placeholder and a missing image is never a broken-image icon.
 */
export function HoldingArt({
  imageUrl,
  name,
  cardId,
  size = "sm",
}: {
  imageUrl: string | null;
  name: string;
  cardId: string;
  size?: ArtSize;
}) {
  return (
    <span className={`cg-cd-art cg-cd-art--${size}`}>
      <CardImage
        imageUrl={imageUrl}
        name={name}
        seed={cardId}
        imgClassName="cg-cd-art-img"
        wrapperClassName="cg-cd-art-fallback"
        iniClassName="cg-cd-art-ini"
        showName={false}
      />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Sparkline
// ---------------------------------------------------------------------------

/**
 * Tiny trend line. Renders nothing at all when there are too few points —
 * an empty axis box implies "flat", which is a different claim from "we have
 * no history for this card".
 */
export function Sparkline({
  points,
  direction,
  width = 78,
  height = 22,
  title,
}: {
  points: string;
  direction: Direction;
  width?: number;
  height?: number;
  title?: string;
}) {
  if (!points) return null;
  return (
    <svg
      className={`cg-cd-spark cg-cd-spark--${direction}`}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      preserveAspectRatio="none"
      role="img"
      aria-label={title ?? "Price trend"}
    >
      {title && <title>{title}</title>}
      <polyline
        points={points}
        fill="none"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Trust glyph
// ---------------------------------------------------------------------------

/**
 * Three ascending bars, filled to the holding's confidence level — the compact
 * per-row counterpart to the page's value-confidence banner. It carries a
 * title so the reason is one hover away; the banner carries the explanation in
 * full, which is why this stays a glyph and never becomes a table column.
 */
export function TrustGlyph({
  level,
  label,
  title,
}: {
  level: 1 | 2 | 3;
  label?: string;
  title: string;
}) {
  return (
    <span className="cg-cd-trust" title={title}>
      <span className={`cg-cd-trust-bars cg-cd-trust-bars--${level}`} aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {label && <span className="cg-cd-trust-label">{label}</span>}
      <span className="sr-only">{title}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Bars
// ---------------------------------------------------------------------------

export type BarTone = "accent" | "neutral" | "positive";

/** Labelled progress/magnitude bar. `pct` is 0–100 and is clamped. */
export function MeterBar({
  pct,
  tone = "accent",
  size = "md",
}: {
  pct: number;
  tone?: BarTone;
  size?: "sm" | "md" | "lg";
}) {
  const width = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  return (
    <span className={`cg-cd-bar cg-cd-bar--${size}`}>
      <i
        className={`cg-cd-bar-fill cg-cd-bar-fill--${tone}`}
        style={{ width: `${width.toFixed(1)}%` }}
      />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Section shell
// ---------------------------------------------------------------------------

/**
 * A page module: eyebrow heading, optional right-hand meta or control, body.
 * `tone="raised"` picks the alternating band the design uses to separate
 * adjacent modules without adding another rule.
 */
export function Section({
  title,
  meta,
  control,
  tone = "flat",
  className,
  children,
  footer,
}: {
  title: string;
  meta?: ReactNode;
  control?: ReactNode;
  tone?: "flat" | "raised";
  className?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section
      className={`cg-cd-section cg-cd-section--${tone}${className ? ` ${className}` : ""}`}
    >
      <div className="cg-cd-section-head">
        <h2 className="cg-cd-eyebrow">{title}</h2>
        {meta && <span className="cg-cd-section-meta">{meta}</span>}
        {control && <div className="cg-cd-section-control">{control}</div>}
      </div>
      {children}
      {footer && <div className="cg-cd-section-foot">{footer}</div>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

export type SegmentOption<T extends string> = { value: T; label: string };

/**
 * Segmented control. Rendered as real radio-ish buttons with `aria-pressed`
 * rather than a select, because the options are the design's primary way of
 * re-keying a module and need to be visible without opening anything.
 */
export function SegmentedToggle<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = "md",
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  size?: "sm" | "md";
}) {
  return (
    <div className={`cg-cd-seg cg-cd-seg--${size}`} role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`cg-cd-seg-btn${option.value === value ? " is-active" : ""}`}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * VIEW ALL / SHOW LESS. Expands its list in place — it never navigates, so the
 * reader keeps their scroll position and the rest of the page's context.
 * Renders nothing when the list already fits.
 */
export function ViewAllButton({
  expanded,
  hiddenCount,
  onToggle,
  labelWhenCollapsed,
}: {
  expanded: boolean;
  hiddenCount: number;
  onToggle: () => void;
  labelWhenCollapsed?: string;
}) {
  if (!expanded && hiddenCount <= 0) return null;
  return (
    <button type="button" className="cg-cd-viewall" onClick={onToggle}>
      {expanded
        ? "Show less ↑"
        : (labelWhenCollapsed ?? `View all ${hiddenCount > 0 ? `· ${hiddenCount} more ` : ""}→`)}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/** A signed figure coloured by direction — green up, rose down, muted flat. */
export function DeltaValue({
  children,
  value,
  className,
}: {
  children: ReactNode;
  value: number | null | undefined;
  className?: string;
}) {
  return (
    <span
      className={`cg-cd-delta cg-cd-delta--${directionOf(value)}${
        className ? ` ${className}` : ""
      }`}
    >
      {children}
    </span>
  );
}

/** The gain/loss pill beside the hero value. */
export function ChangePill({
  value,
  children,
}: {
  value: number | null | undefined;
  children: ReactNode;
}) {
  const direction = directionOf(value);
  return (
    <span className={`cg-cd-pill cg-cd-pill--${direction}`}>
      {direction !== "flat" && (
        <span aria-hidden="true">{direction === "up" ? "▲" : "▼"} </span>
      )}
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/**
 * A card row that links to the card's detail page. Every ranked list on this
 * page is a list of links — the design's stated goal is that a row give the
 * reader a reason to click it.
 */
export function CardRowLink({
  cardId,
  className,
  children,
}: {
  cardId: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link to={`/card/${cardId}`} className={`cg-cd-row${className ? ` ${className}` : ""}`}>
      {children}
    </Link>
  );
}

/**
 * Name over subtitle, both truncating inside a `min-width: 0` flex child.
 * Values in these rows never truncate — that rule is enforced in CSS, but it
 * only works if the name lives in this wrapper.
 */
export function RowIdentity({
  name,
  subtitle,
  tag,
  tagTone,
}: {
  name: string;
  subtitle?: string | null;
  tag?: string | null;
  tagTone?: "grade" | "finish";
}) {
  return (
    <span className="cg-cd-row-id">
      <span className="cg-cd-row-name-line">
        <span className="cg-cd-row-name">{name}</span>
        {tag && <span className={`cg-cd-tag cg-cd-tag--${tagTone ?? "finish"}`}>{tag}</span>}
      </span>
      {subtitle && <span className="cg-cd-row-sub">{subtitle}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------

/**
 * Empty module state. Kept deliberately quiet: several modules are legitimately
 * empty for a new collection, and a page of loud warnings reads as broken
 * rather than new.
 */
export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="cg-cd-empty">{children}</p>;
}

/** Skeleton rows while a module's data is in flight. */
export function SkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <div className="cg-cd-skeleton" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="cg-cd-skeleton-row" />
      ))}
    </div>
  );
}

/**
 * A whole module in its not-yet-loaded state: the panel shell with its title
 * showing, rows shimmering.
 *
 * The title is real text, not a grey bar. A collector waiting on the page can
 * see WHICH panel is still coming — and the layout below the fold doesn't jump
 * when a heading appears out of nowhere.
 */
export function SkeletonSection({
  title,
  rows = 4,
  tone = "flat",
  className,
}: {
  title: string;
  rows?: number;
  tone?: "flat" | "raised";
  className?: string;
}) {
  return (
    <section
      className={`cg-cd-section cg-cd-section--${tone}${className ? ` ${className}` : ""}`}
      aria-busy="true"
    >
      <div className="cg-cd-section-head">
        <h2 className="cg-cd-eyebrow">{title}</h2>
      </div>
      <SkeletonRows count={rows} />
    </section>
  );
}

/**
 * The locked state for a paid module. Free users see that the feature exists
 * and what it would tell them — the design rule is visible-but-locked, never
 * hidden, so nobody has to guess what they are missing.
 */
export function LockedPanel({
  children,
  cta = "Upgrade to Collector Pro →",
}: {
  children: ReactNode;
  cta?: string;
}) {
  return (
    <PaidLock variant="panel" message={children} cta={cta} />
  );
}

// ---------------------------------------------------------------------------
// Quantity stepper
// ---------------------------------------------------------------------------

/**
 * The −/count/+ control on a holding row, with its own last-copy confirmation.
 *
 * Removing the last copy drops the holding off the page entirely — destructive
 * enough to deserve a confirm, and cheap enough to undo by pressing + again if
 * it were not. The confirm lives here rather than in the row so both the
 * singles and sealed lists get it without either owning the state.
 *
 * Rendered outside the row's link by every caller, so a quantity change never
 * navigates. Buttons are 44×44 by stylesheet (the design's mobile tap target).
 */
export function QuantityStepper({
  quantity,
  label,
  onAdjust,
  confirmCopy,
  disabled = false,
  disabledTitle,
}: {
  quantity: number;
  /** Names the thing being stepped, for the aria-labels and the confirm copy. */
  label: string;
  onAdjust: (delta: 1 | -1) => void;
  /** Overrides the last-copy confirm question. */
  confirmCopy?: string;
  /**
   * Read-only collection (an archived binder — see `collectionWriteGate.ts`).
   * Both buttons go inert and carry `disabledTitle` as their tooltip; the
   * count still renders, because what you own is data and doesn't stop being
   * true when the binder is archived.
   */
  disabled?: boolean;
  disabledTitle?: string;
}) {
  const [confirming, setConfirming] = useState(false);

  function handleDecrement() {
    if (quantity <= 1 && !confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    onAdjust(-1);
  }

  return (
    <>
      <div className="cg-cd-stepper">
        <button
          type="button"
          className="cg-cd-step-btn"
          aria-label={`Remove one ${label}`}
          disabled={disabled || quantity <= 0}
          title={disabled ? disabledTitle : undefined}
          onClick={handleDecrement}
        >
          −
        </button>
        <span className="cg-cd-step-count" aria-live="polite">
          <RollingCount value={quantity} />
        </span>
        <button
          type="button"
          className="cg-cd-step-btn"
          aria-label={`Add one ${label}`}
          disabled={disabled}
          title={disabled ? disabledTitle : undefined}
          onClick={() => {
            setConfirming(false);
            onAdjust(1);
          }}
        >
          +
        </button>
      </div>

      {confirming && (
        <p className="cg-cd-confirm" role="alert">
          {confirmCopy ?? `Remove your last copy of ${label}?`}
          <button type="button" className="cg-cd-confirm-yes" onClick={handleDecrement}>
            Remove
          </button>
          <button
            type="button"
            className="cg-cd-confirm-no"
            onClick={() => setConfirming(false)}
          >
            Keep
          </button>
        </p>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Holdings group shell
// ---------------------------------------------------------------------------

/**
 * A collapsible holdings group: caret, name, meta, total and optional move.
 *
 * The group total stays in the header when collapsed — a set or product line
 * should be judgeable without expanding it, which was the fix for the old
 * page's flat 400-row wall. An unnamed group (grouping turned off) renders its
 * rows with no header rather than an empty bar.
 */
export function HoldingsGroupShell({
  name,
  meta,
  totalLabel,
  deltaCents,
  deltaLabel,
  collapsed,
  onToggle,
  children,
}: {
  name: string;
  /** "12 holdings" / "7 products · 2 not owned" — the caller counts. */
  meta: string;
  totalLabel: string;
  deltaCents: number | null;
  deltaLabel: string | null;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  if (!name) return <>{children}</>;
  return (
    <div className="cg-cd-group">
      <button
        type="button"
        className="cg-cd-group-head"
        aria-expanded={!collapsed}
        onClick={onToggle}
      >
        <span className="cg-cd-group-caret" aria-hidden="true">
          {collapsed ? "▸" : "▾"}
        </span>
        <span className="cg-cd-group-name">{name}</span>
        <span className="cg-cd-group-count">{meta}</span>
        <span className="cg-cd-group-total">{totalLabel}</span>
        {deltaCents != null && deltaLabel != null && (
          <DeltaValue value={deltaCents} className="cg-cd-group-delta">
            {deltaLabel}
          </DeltaValue>
        )}
      </button>

      {!collapsed && children}
    </div>
  );
}
