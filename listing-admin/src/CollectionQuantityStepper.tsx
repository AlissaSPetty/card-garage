/**
 * Compact − qty + stepper for collection quantities. Presentational only —
 * quantity state and persistence live in useCollection.ts / useCollectionLots.ts.
 *
 * Used inside the grid tile pricing table (which sits outside the tile <Link>
 * but alongside other interactive cells), so clicks stop propagation like the
 * existing `comp-metric-toggle` buttons.
 *
 * The +/- buttons always adjust immediately (never intercepted) so rapid
 * clicking to set a quantity stays a single click per unit. When
 * `onAddWithPrice` is supplied, a separate "$" icon button (same square
 * shape as the +/- buttons, green accent) opens a portaled popover (pattern
 * mirrors SoldTrustMeter.tsx's
 * receipt popover — escapes tile overflow, closes on outside
 * click/Escape/scroll/resize, never navigates the tile's <Link>) to
 * optionally log a purchase price/date, decoupled from the stepper. Leaving
 * price blank ("Skip") behaves exactly like onAdjust — no lot is written.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type CollectionQuantityStepperProps = {
  quantity: number;
  onAdjust: (delta: 1 | -1) => void;
  finishLabel: string;
  disabled?: boolean;
  onAddWithPrice?: (opts: { quantity: number; priceCents: number | null; acquiredAt: string }) => void;
  /**
   * Logged-out interception (public browsing, 2026-07-16): when set, every
   * button (−/+/$) calls this instead of adjusting or opening the popover —
   * callers pass useSignInPrompt().open, which anchors a "Sign in →" popover
   * to the clicked button (the event is forwarded for the anchor rect).
   * Component stays presentational; it has no session knowledge of its own.
   */
  onRequireAuth?: (e: React.MouseEvent) => void;
};

const POPOVER_WIDTH = 230;
const POPOVER_EST_HEIGHT = 110;

function AddPricePopover({
  style,
  popRef,
  onSkip,
  onAdd,
}: {
  style: React.CSSProperties;
  popRef: React.RefObject<HTMLDivElement | null>;
  onSkip: (qty: number) => void;
  onAdd: (opts: { quantity: number; priceCents: number; acquiredAt: string }) => void;
}) {
  const [qty, setQty] = useState("1");
  const [price, setPrice] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  const priceRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => priceRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);

  return (
    <div
      ref={popRef}
      className="db-price-popover"
      role="dialog"
      aria-label="Log price paid"
      style={style}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <form
        className="cd-lot-form"
        onSubmit={(e) => {
          e.preventDefault();
          const q = parseInt(qty, 10);
          if (!q || q < 1) {
            setError("Enter a valid quantity.");
            return;
          }
          const trimmed = price.trim();
          if (trimmed === "") {
            setError(null);
            onSkip(q);
            return;
          }
          const dollars = parseFloat(trimmed);
          if (isNaN(dollars) || dollars < 0) {
            setError("Enter a valid price.");
            return;
          }
          setError(null);
          onAdd({ quantity: q, priceCents: Math.round(dollars * 100), acquiredAt: date });
        }}
      >
        <input
          type="number"
          className="cd-lot-input cd-lot-input--qty"
          value={qty}
          min={1}
          max={99}
          onChange={(e) => setQty(e.target.value)}
          aria-label="Quantity"
          placeholder="Qty"
        />
        <input
          ref={priceRef}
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
          <button type="submit" className="cd-lot-save">
            Add
          </button>
          <button
            type="button"
            className="cd-lot-cancel"
            onClick={() => {
              const q = parseInt(qty, 10);
              onSkip(q > 0 ? q : 1);
            }}
          >
            Skip
          </button>
        </div>
        {error && <span className="cd-lot-error">{error}</span>}
      </form>
    </div>
  );
}

export default function CollectionQuantityStepper({
  quantity,
  onAdjust,
  finishLabel,
  disabled = false,
  onAddWithPrice,
  onRequireAuth,
}: CollectionQuantityStepperProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties | null>(null);
  const priceBtnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node;
      if (popRef.current?.contains(target) || priceBtnRef.current?.contains(target)) return;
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

  const openPricePopover = (e: React.MouseEvent) => {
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
    const rect = priceBtnRef.current?.getBoundingClientRect();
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
    <span className="collection-stepper">
      <button
        type="button"
        className="collection-stepper-button"
        aria-label={`Remove one ${finishLabel} from collection`}
        disabled={disabled || quantity <= 0}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (onRequireAuth) {
            onRequireAuth(e);
            return;
          }
          onAdjust(-1);
        }}
      >
        −
      </button>
      <span
        className={`collection-stepper-count tabular-nums${quantity > 0 ? " collection-stepper-count--owned" : ""}`}
        role="status"
        aria-live="polite"
        aria-label={`${quantity} ${finishLabel} in collection`}
      >
        {quantity}
      </span>
      <button
        type="button"
        className="collection-stepper-button"
        aria-label={`Add one ${finishLabel} to collection`}
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (onRequireAuth) {
            onRequireAuth(e);
            return;
          }
          onAdjust(1);
        }}
      >
        +
      </button>
      {onAddWithPrice && (
        <button
          ref={priceBtnRef}
          type="button"
          className="collection-stepper-button collection-stepper-price-btn"
          aria-label={`Log price paid for ${finishLabel}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          onClick={openPricePopover}
        >
          $
        </button>
      )}
      {open &&
        pos &&
        onAddWithPrice &&
        createPortal(
          <AddPricePopover
            style={pos}
            popRef={popRef}
            onSkip={(qty) => {
              setOpen(false);
              onAddWithPrice({ quantity: qty, priceCents: null, acquiredAt: new Date().toISOString().slice(0, 10) });
            }}
            onAdd={(opts) => {
              setOpen(false);
              onAddWithPrice(opts);
            }}
          />,
          document.body,
        )}
    </span>
  );
}
