/**
 * "+ Graded" quick-add button + popover for the dashboard grid tiles
 * (Inventory Grid redesign, 2026-07) — lets a user log a graded copy
 * directly from the catalog grid instead of only from CardDetailPage.
 *
 * Mirrors CollectionQuantityStepper's price-popover pattern (portaled,
 * closes on outside click/Escape/scroll/resize, never navigates the tile's
 * <Link>) and CardDetailPage's existing graded-add form: company + grade
 * selects, optional price/date. No price → a plain
 * graded_collection_adjust_quantity bump (delta 1); a price → a
 * collection_add_lot() cost-basis lot, which bumps the same holding in one
 * transaction (see useCollectionLots.ts / CardDetailPage.tsx).
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** Users own what they own — not limited to grades with price data (same list as CardDetailPage.tsx). */
const GRADING_COMPANIES = ["PSA", "CGC", "BGS", "SGC"] as const;
const GRADE_OPTIONS = [
  "10", "9.5", "9", "8.5", "8", "7.5", "7", "6.5", "6",
  "5.5", "5", "4.5", "4", "3.5", "3", "2.5", "2", "1.5", "1",
] as const;

export type GradedQuickAddProps = {
  onAdjust: (company: string, grade: string) => void;
  onAddWithPrice: (opts: { company: string; grade: string; priceCents: number; acquiredAt: string }) => void;
  onRequireAuth?: (e: React.MouseEvent) => void;
  disabled?: boolean;
};

const POPOVER_WIDTH = 240;
const POPOVER_EST_HEIGHT = 170;

function GradedPopover({
  style,
  popRef,
  onSkip,
  onAdd,
}: {
  style: React.CSSProperties;
  popRef: React.RefObject<HTMLDivElement | null>;
  onSkip: (company: string, grade: string) => void;
  onAdd: (opts: { company: string; grade: string; priceCents: number; acquiredAt: string }) => void;
}) {
  const [company, setCompany] = useState<string>(GRADING_COMPANIES[0]);
  const [grade, setGrade] = useState<string>(GRADE_OPTIONS[0]);
  const [price, setPrice] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);

  return (
    <div
      ref={popRef}
      className="db-price-popover db-graded-popover"
      role="dialog"
      aria-label="Add graded copy"
      style={style}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <form
        className="cd-lot-form"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = price.trim();
          if (trimmed === "") {
            setError(null);
            onSkip(company, grade);
            return;
          }
          const dollars = parseFloat(trimmed);
          if (isNaN(dollars) || dollars < 0) {
            setError("Enter a valid price.");
            return;
          }
          setError(null);
          onAdd({ company, grade, priceCents: Math.round(dollars * 100), acquiredAt: date });
        }}
      >
        <div className="db-graded-popover-grade-row">
          <select
            className="cd-lot-input"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            aria-label="Grading company"
          >
            {GRADING_COMPANIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select
            className="cd-lot-input"
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
            aria-label="Grade"
          >
            {GRADE_OPTIONS.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </div>
        <input
          type="number"
          className="cd-lot-input cd-lot-input--price"
          value={price}
          min={0}
          step="0.01"
          onChange={(e) => setPrice(e.target.value)}
          aria-label="Price paid (optional)"
          placeholder="Price (opt.)"
        />
        <input
          type="date"
          className="cd-lot-input cd-lot-input--date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          aria-label="Date acquired"
        />
        <div className="db-price-popover-actions">
          <button type="submit" className="cd-lot-save db-graded-popover-save">
            Add graded
          </button>
          <button type="button" className="cd-lot-cancel" onClick={() => onSkip(company, grade)}>
            Skip
          </button>
        </div>
        {error && <span className="cd-lot-error">{error}</span>}
      </form>
    </div>
  );
}

export default function GradedQuickAdd({
  onAdjust,
  onAddWithPrice,
  onRequireAuth,
  disabled = false,
}: GradedQuickAddProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node;
      if (popRef.current?.contains(target) || btnRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const openPopover = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (onRequireAuth) {
      onRequireAuth(e);
      return;
    }
    if (open) {
      setOpen(false);
      return;
    }
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - POPOVER_WIDTH - 8));
    const openUp =
      rect.bottom + POPOVER_EST_HEIGHT > window.innerHeight && rect.top > POPOVER_EST_HEIGHT;
    setPos(
      openUp
        ? { left, bottom: window.innerHeight - rect.top + 6, width: POPOVER_WIDTH }
        : { left, top: rect.bottom + 6, width: POPOVER_WIDTH },
    );
    setOpen(true);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="db-graded-quick-add-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={openPopover}
      >
        + Graded
      </button>
      {open &&
        pos &&
        createPortal(
          <GradedPopover
            style={pos}
            popRef={popRef}
            onSkip={(company, grade) => {
              setOpen(false);
              onAdjust(company, grade);
            }}
            onAdd={(opts) => {
              setOpen(false);
              onAddWithPrice(opts);
            }}
          />,
          document.body,
        )}
    </>
  );
}
