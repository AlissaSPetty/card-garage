import type { ReactNode } from "react";
import { cx } from "./cx";
import { IconCheck, IconClose, IconFilter } from "./icons";
import { PRIMARY_COLORS, usePrimaryColor } from "../primaryColor";

export type SegOption<T extends string> = { value: T; label: ReactNode; disabled?: boolean };

/** Pick one of two to five. `label` names the group for screen readers. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: readonly SegOption<T>[];
  value: T;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div className={cx("cx-seg", className)} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="cx-seg-btn"
          aria-pressed={o.value === value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export type SortDir = "asc" | "desc";
export type SortOption<T extends string> = { value: T; label: string; defaultDir?: SortDir };

/**
 * "Sort  Card # ↑  Price  Name". Tapping the active chip flips its direction;
 * tapping another selects it in its `defaultDir` (asc unless set).
 * `sticky` pins the row just below the site header.
 */
export function SortBar<T extends string>({
  options,
  value,
  dir,
  onChange,
  sticky = false,
  label = "Sort",
}: {
  options: readonly SortOption<T>[];
  value: T;
  dir: SortDir;
  onChange: (value: T, dir: SortDir) => void;
  sticky?: boolean;
  label?: string;
}) {
  return (
    <div className={cx("cx-sort", sticky && "cx-sort--sticky")} role="group" aria-label={label}>
      <span className="cx-sort-label" aria-hidden="true">
        {label}
      </span>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            className="cx-chip"
            aria-pressed={active}
            onClick={() =>
              onChange(o.value, active ? (dir === "asc" ? "desc" : "asc") : (o.defaultDir ?? "asc"))
            }
          >
            {o.label}
            {active && (
              <>
                <span aria-hidden="true"> {dir === "asc" ? "↑" : "↓"}</span>
                <span className="cx-sr"> {dir === "asc" ? "ascending" : "descending"}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * A pill. With `onClick` it is a toggle (`pressed`); with `onRemove` it is an
 * applied filter with an X.
 */
export function Chip({
  children,
  pressed,
  onClick,
  onRemove,
  removeLabel,
}: {
  children: ReactNode;
  pressed?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  /** Accessible name of the X, e.g. "Remove Illustration Rare". */
  removeLabel?: string;
}) {
  if (onRemove) {
    return (
      <span className="cx-chip cx-chip--applied">
        {children}
        <button type="button" className="cx-chip-x" aria-label={removeLabel ?? "Remove"} onClick={onRemove}>
          <IconClose size={16} />
        </button>
      </span>
    );
  }
  return (
    <button type="button" className="cx-chip" aria-pressed={pressed ?? false} onClick={onClick}>
      {children}
    </button>
  );
}

/** Holds Chips. Wraps by default; `scroll` keeps one line that swipes. */
export function ChipRow({
  label,
  scroll = false,
  children,
}: {
  label: string;
  scroll?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx("cx-chips", scroll && "cx-chips--scroll")} role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** Opens the filter sheet. `count` is how many filters are on. */
export function FilterButton({ count = 0, onClick }: { count?: number; onClick: () => void }) {
  return (
    <button
      type="button"
      className="cx-btn cx-btn--primary cx-btn--sm"
      aria-haspopup="dialog"
      onClick={onClick}
    >
      <IconFilter size={22} />
      Filters
      {count > 0 && (
        <span className="cx-count">
          {count}
          <span className="cx-sr"> on</span>
        </span>
      )}
    </button>
  );
}

/** "− 2 +" pill. `label` is what is being counted, e.g. "Mewtwo, Normal". */
export function Stepper({
  value,
  onChange,
  label,
  min = 0,
  max = Number.POSITIVE_INFINITY,
  disabled = false,
}: {
  value: number;
  onChange: (next: number) => void;
  label: string;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  return (
    <span className="cx-step" role="group" aria-label={label}>
      <button
        type="button"
        className="cx-step-btn"
        aria-label={`Remove one ${label}`}
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <span className="cx-step-n" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className="cx-step-btn"
        aria-label={`Add one ${label}`}
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </span>
  );
}

/** A labelled on/off switch row. */
export function Toggle({
  label,
  sub,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  sub?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="cx-toggle"
      onClick={() => onChange(!checked)}
    >
      <span className="cx-row-main">
        <span className="cx-row-title">{label}</span>
        {sub != null && <span className="cx-row-sub">{sub}</span>}
      </span>
      <span className="cx-switch" aria-hidden="true" />
    </button>
  );
}

/** Square checkbox with a label that can hold links ("I agree to the Terms"). */
export function Checkbox({
  checked,
  onChange,
  children,
  id,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  children: ReactNode;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <label className="cx-check">
      <input
        id={id}
        type="checkbox"
        className="cx-check-input"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="cx-check-box" aria-hidden="true">
        <IconCheck size={16} strokeWidth={3.4} />
      </span>
      <span>{children}</span>
    </label>
  );
}

/** The six colour swatches. Picking one repaints the app straight away. */
export function ColorPicker({ size = "sm" }: { size?: "sm" | "lg" }) {
  const [color, setColor] = usePrimaryColor();
  return (
    <fieldset className={cx("cx-swatches", size === "lg" && "cx-swatches--lg")}>
      <legend className="cx-sr">Your color</legend>
      {PRIMARY_COLORS.map((c) => (
        <label key={c.id} className="cx-swatch">
          <input
            type="radio"
            name={`cx-primary-${size}`}
            value={c.id}
            checked={c.id === color}
            onChange={() => setColor(c.id)}
            style={{ background: c.block }}
          />
          <span className={size === "sm" ? "cx-sr" : undefined}>{c.name}</span>
        </label>
      ))}
    </fieldset>
  );
}
