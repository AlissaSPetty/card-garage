/**
 * Compact collection-quantity control. Presentational only — quantity state
 * and persistence live in useCollection.ts / useCollectionLots.ts.
 *
 * Two entry points, both anchored popovers (via the shared
 * useAnchoredPopover/<AnchoredPopover> primitives — escapes tile overflow,
 * closes on outside click/Escape/scroll/resize, never navigates the tile's
 * <Link>):
 *  - "Quick Add" opens a small − qty + dropdown for immediate, no-price
 *    adjustments (the +/- buttons inside it always adjust immediately —
 *    never intercepted — so rapid clicking to set a quantity stays one click
 *    per unit).
 *  - "Add with details" (only rendered when `onAddWithPrice` is supplied)
 *    opens the existing qty/price/date popover. Leaving price blank ("Skip")
 *    behaves exactly like the quick-add +/- — no lot is written.
 *
 * Used inside the grid tile pricing table (which sits outside the tile <Link>
 * but alongside other interactive cells), so clicks stop propagation like the
 * existing `comp-metric-toggle` buttons.
 */
import { useEffect, useRef, useState } from "react";
import { AnchoredPopover, useAnchoredPopover } from "./ui/AnchoredPopover";
import { IconPencil, IconCalendar, IconPlus } from "./ui/icons";
import { RollingCount } from "./ui/RollingCount";
import { MAX_LOT_PRICE_CENTS } from "./useCollectionLots";

const MAX_LOT_PRICE_DOLLARS = MAX_LOT_PRICE_CENTS / 100;

export type CollectionQuantityStepperProps = {
  quantity: number;
  onAdjust: (delta: 1 | -1) => void;
  finishLabel: string;
  disabled?: boolean;
  /**
   * Tooltip explaining WHY the control is disabled (e.g. "Archived — read
   * only"). Rendered as the buttons' `title` so a disabled stepper says
   * something rather than silently refusing the click. Presentational only —
   * the caller decides the reason (see `collectionWriteGate.ts`).
   */
  disabledTitle?: string;
  onAddWithPrice?: (opts: { quantity: number; priceCents: number | null; acquiredAt: string }) => void;
  /**
   * Disables ONLY the "-" button (independent of `disabled`, which affects
   * every button). Used when quick-add writes a lot: once no unpriced entry
   * remains to decrement, removing a unit must go through that priced lot's
   * own delete button instead of the stepper.
   */
  disableDecrement?: boolean;
  /**
   * Logged-out interception (public browsing, 2026-07-16): when set, every
   * button ("Quick Add"/"Add with details", and the −/+ inside the quick-add
   * dropdown) calls this instead of adjusting or opening a popover — callers
   * pass useSignInPrompt().open, which anchors a "Sign in →" popover to the
   * clicked button (the event is forwarded for the anchor rect). Component
   * stays presentational; it has no session knowledge of its own.
   */
  onRequireAuth?: (e: React.MouseEvent) => void;
  /**
   * CardDetailPage's raw-finish rows (2026-07-20): when set, "Quick Add" is a
   * plain one-way button — no count, no dropdown, no "-". A click always
   * calls `onAdjust(1)` directly; removal instead happens per logged line
   * item via `ReduceLotButton` below (see that row's "Quick Add" note in
   * CLAUDE.md for why: the line-item list already IS the removal UI once a
   * lot exists per unit, so a redundant "-" here would be a second,
   * disagreeing way to remove the same unit). Dashboard grid tiles omit this
   * prop and keep the dropdown, since a tile has no line-item list to fall
   * back on.
   */
  hideStepperDropdown?: boolean;
  /**
   * Overrides the quick-add button's label (default "Quick Add"). Used by
   * CardDetailPage's raw-finish rows ("Add Card") to read naturally next to
   * the price/date disclosure above it.
   */
  quickAddLabel?: string;
  /**
   * Dashboard/set-completion tiles (2026-07-23): when set, renders a plain
   * green "+" and neutral "−" directly inline — no "Quick Add" text button,
   * no dropdown. The count is shown between the two buttons. Callers must
   * handle their own auth gate via onRequireAuth; the buttons respect it the
   * same way the Quick Add button does.
   */
  inlineButtons?: boolean;
};

const DETAILS_POPOVER_WIDTH = 230;
const DETAILS_POPOVER_EST_HEIGHT = 110;
const QUICK_ADD_POPOVER_WIDTH = 110;
const QUICK_ADD_POPOVER_EST_HEIGHT = 44;
const REDUCE_POPOVER_WIDTH = 190;
const REDUCE_POPOVER_EST_HEIGHT = 100;
const EDIT_PRICE_POPOVER_WIDTH = 160;
const EDIT_PRICE_POPOVER_EST_HEIGHT = 90;

/** Inner content of the "Add with details" popover (the box + dismissal come
 *  from <AnchoredPopover>). */
function AddPricePopoverBody({
  onSkip,
  onAdd,
}: {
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
        if (dollars > MAX_LOT_PRICE_DOLLARS) {
          setError(`Price must be $${MAX_LOT_PRICE_DOLLARS.toLocaleString()} or less.`);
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
        max={MAX_LOT_PRICE_DOLLARS}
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
  );
}

/** Inner content of the "remove quantity" popover. */
function ReduceQuantityBody({
  maxQuantity,
  onReduce,
  onDeleteAll,
}: {
  maxQuantity: number;
  onReduce: (amount: number) => void;
  onDeleteAll: () => void;
}) {
  const [amount, setAmount] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);

  return (
    <form
      className="cd-lot-form"
      onSubmit={(e) => {
        e.preventDefault();
        const n = parseInt(amount, 10);
        if (!n || n < 1 || n > maxQuantity) {
          setError(`Enter 1–${maxQuantity}.`);
          return;
        }
        setError(null);
        onReduce(n);
      }}
    >
      <input
        ref={inputRef}
        type="number"
        className="cd-lot-input cd-lot-input--qty"
        value={amount}
        min={1}
        max={maxQuantity}
        onChange={(e) => setAmount(e.target.value)}
        aria-label="Quantity to remove"
      />
      <div className="db-price-popover-actions">
        <button type="submit" className="cd-lot-save">
          Remove
        </button>
        <button type="button" className="cd-lot-cancel" onClick={onDeleteAll}>
          Delete all {maxQuantity}
        </button>
      </div>
      {error && <span className="cd-lot-error">{error}</span>}
    </form>
  );
}

/**
 * "x" delete affordance for a logged line item (used on quick-added/unpriced
 * lot rows — see the `hideStepperDropdown` doc above). At quantity 1 it's a
 * plain immediate delete; above that it opens a small popover so the user
 * picks how many units to remove, or deletes the whole line at once,
 * instead of the "x" silently guessing.
 */
export function ReduceLotButton({
  quantity,
  itemLabel,
  onReduce,
  onDeleteAll,
  disabled = false,
  disabledTitle,
}: {
  quantity: number;
  itemLabel: string;
  onReduce: (amount: number) => void;
  onDeleteAll: () => void;
  /** Read-only collection (archived binder) — see `collectionWriteGate.ts`. */
  disabled?: boolean;
  disabledTitle?: string;
}) {
  const { pos, ref, open, close, isOpen } = useAnchoredPopover({
    width: REDUCE_POPOVER_WIDTH,
    estHeight: REDUCE_POPOVER_EST_HEIGHT,
    avoidKeyboard: true,
  });

  if (quantity <= 1 || disabled) {
    return (
      <button
        type="button"
        className="cd-lot-delete"
        aria-label={`Remove ${itemLabel}`}
        disabled={disabled}
        title={disabled ? disabledTitle : undefined}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onDeleteAll();
        }}
      >
        ×
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        className="cd-lot-delete"
        aria-label={`Remove from ${itemLabel} (${quantity} logged)`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (isOpen) {
            close();
            return;
          }
          open(e);
        }}
      >
        ×
      </button>
      <AnchoredPopover pos={pos} popRef={ref} className="db-price-popover" ariaLabel="Remove quantity">
        <ReduceQuantityBody
          maxQuantity={quantity}
          onReduce={(amount) => {
            close();
            onReduce(amount);
          }}
          onDeleteAll={() => {
            close();
            onDeleteAll();
          }}
        />
      </AnchoredPopover>
    </>
  );
}

/** Inner content of the "edit price" popover. */
function EditPriceBody({
  initialPriceCents,
  onSave,
}: {
  initialPriceCents: number | null;
  onSave: (priceCents: number) => void;
}) {
  const [price, setPrice] = useState(initialPriceCents != null ? (initialPriceCents / 100).toFixed(2) : "");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);

  return (
    <form
      className="cd-lot-form"
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = price.trim();
        const dollars = parseFloat(trimmed);
        if (trimmed === "" || isNaN(dollars) || dollars < 0) {
          setError("Enter a valid price.");
          return;
        }
        if (dollars > MAX_LOT_PRICE_DOLLARS) {
          setError(`Price must be $${MAX_LOT_PRICE_DOLLARS.toLocaleString()} or less.`);
          return;
        }
        setError(null);
        onSave(Math.round(dollars * 100));
      }}
    >
      <input
        ref={inputRef}
        type="number"
        className="cd-lot-input cd-lot-input--price"
        value={price}
        min={0}
        max={MAX_LOT_PRICE_DOLLARS}
        step="0.01"
        onChange={(e) => setPrice(e.target.value)}
        aria-label="Price paid"
        placeholder="Price"
      />
      <button type="submit" className="cd-lot-save">
        Save
      </button>
      {error && <span className="cd-lot-error">{error}</span>}
    </form>
  );
}

/**
 * "Click to edit" affordance for a logged line's price — wraps the existing
 * price display (passed as `children`, so both the "no price logged" and
 * "$X.XX" markup stay exactly as each call site already renders them) in a
 * button that opens a small popover to set/change the price. Used on both
 * raw-finish and graded lot rows in CardDetailPage so a price can be added
 * after the fact (or corrected) without deleting and re-adding the line.
 */
export function EditLotPriceButton({
  priceCents,
  itemLabel,
  onSave,
  children,
  disabled = false,
  disabledTitle,
}: {
  priceCents: number | null;
  itemLabel: string;
  onSave: (priceCents: number) => void;
  children: React.ReactNode;
  /** Read-only collection (archived binder) — see `collectionWriteGate.ts`. */
  disabled?: boolean;
  disabledTitle?: string;
}) {
  const { pos, ref, open, close, isOpen } = useAnchoredPopover({
    width: EDIT_PRICE_POPOVER_WIDTH,
    estHeight: EDIT_PRICE_POPOVER_EST_HEIGHT,
    avoidKeyboard: true,
  });

  // Read-only: keep the price VISIBLE (it is data, not an affordance) and drop
  // the button + pencil entirely, rather than shipping a disabled button that
  // still looks editable.
  if (disabled) {
    return (
      <span className="cd-lot-price-edit-btn is-readonly" title={disabledTitle}>
        {children}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className="cd-lot-price-edit-btn"
        aria-label={priceCents == null ? `Add a price for ${itemLabel}` : `Edit price for ${itemLabel}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (isOpen) {
            close();
            return;
          }
          open(e);
        }}
      >
        {children}
        <IconPencil size={12} className="cd-lot-edit-glyph" aria-hidden />
      </button>
      <AnchoredPopover pos={pos} popRef={ref} className="db-price-popover" ariaLabel="Edit price paid">
        <EditPriceBody
          initialPriceCents={priceCents}
          onSave={(cents) => {
            close();
            onSave(cents);
          }}
        />
      </AnchoredPopover>
    </>
  );
}

const EDIT_DATE_POPOVER_WIDTH = 180;
const EDIT_DATE_POPOVER_EST_HEIGHT = 90;

/** Inner content of the "edit acquired date" popover. */
function EditDateBody({
  initialAcquiredAt,
  onSave,
}: {
  initialAcquiredAt: string;
  onSave: (acquiredAt: string) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(initialAcquiredAt || today);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);

  return (
    <form
      className="cd-lot-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!date) {
          setError("Pick a date.");
          return;
        }
        if (date > today) {
          setError("Date can't be in the future.");
          return;
        }
        setError(null);
        onSave(date);
      }}
    >
      <input
        ref={inputRef}
        type="date"
        className="cd-lot-input cd-lot-input--date"
        value={date}
        max={today}
        onChange={(e) => setDate(e.target.value)}
        aria-label="Acquired date"
      />
      <button type="submit" className="cd-lot-save">
        Save
      </button>
      {error && <span className="cd-lot-error">{error}</span>}
    </form>
  );
}

/**
 * "Click to edit" affordance for a logged line's acquired date — the date
 * companion to EditLotPriceButton. Wraps the existing date display (passed as
 * `children`) in a button that opens a small popover to change the date. Used
 * on both raw-finish and graded lot rows in CardDetailPage so any lot's date
 * (notably a backfilled quantity-only holding stamped with today's date) can
 * be corrected without deleting and re-adding the line.
 */
export function EditLotDateButton({
  acquiredAt,
  itemLabel,
  onSave,
  children,
  disabled = false,
  disabledTitle,
}: {
  acquiredAt: string;
  itemLabel: string;
  onSave: (acquiredAt: string) => void;
  children: React.ReactNode;
  /** Read-only collection (archived binder) — see `collectionWriteGate.ts`. */
  disabled?: boolean;
  disabledTitle?: string;
}) {
  const { pos, ref, open, close, isOpen } = useAnchoredPopover({
    width: EDIT_DATE_POPOVER_WIDTH,
    estHeight: EDIT_DATE_POPOVER_EST_HEIGHT,
    avoidKeyboard: true,
  });

  // Read-only: the date stays visible, the edit affordance goes away.
  if (disabled) {
    return (
      <span className="cd-lot-date-edit-btn is-readonly" title={disabledTitle}>
        {children}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className="cd-lot-date-edit-btn"
        aria-label={`Edit acquired date for ${itemLabel}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (isOpen) {
            close();
            return;
          }
          open(e);
        }}
      >
        {children}
        <IconCalendar size={12} className="cd-lot-edit-glyph" aria-hidden />
      </button>
      <AnchoredPopover pos={pos} popRef={ref} className="db-price-popover" ariaLabel="Edit acquired date">
        <EditDateBody
          initialAcquiredAt={acquiredAt}
          onSave={(d) => {
            close();
            onSave(d);
          }}
        />
      </AnchoredPopover>
    </>
  );
}

/** Inner content of the quick-add dropdown (the − count + row). */
function QuickAddDropdownBody({
  quantity,
  finishLabel,
  disabled,
  disableDecrement,
  onAdjust,
}: {
  quantity: number;
  finishLabel: string;
  disabled: boolean;
  disableDecrement: boolean;
  onAdjust: (delta: 1 | -1) => void;
}) {
  return (
    <>
      <button
        type="button"
        className="collection-stepper-button"
        aria-label={`Remove one ${finishLabel} from collection`}
        disabled={disabled || quantity <= 0 || disableDecrement}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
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
        <RollingCount value={quantity} />
      </span>
      <button
        type="button"
        className="collection-stepper-button"
        aria-label={`Add one ${finishLabel} to collection`}
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onAdjust(1);
        }}
      >
        +
      </button>
    </>
  );
}

export default function CollectionQuantityStepper({
  quantity,
  onAdjust,
  finishLabel,
  disabled = false,
  disabledTitle,
  onAddWithPrice,
  onRequireAuth,
  disableDecrement = false,
  hideStepperDropdown = false,
  quickAddLabel = "Quick Add",
  inlineButtons = false,
}: CollectionQuantityStepperProps) {
  const quickAdd = useAnchoredPopover({
    width: QUICK_ADD_POPOVER_WIDTH,
    estHeight: QUICK_ADD_POPOVER_EST_HEIGHT,
  });
  const details = useAnchoredPopover({
    width: DETAILS_POPOVER_WIDTH,
    estHeight: DETAILS_POPOVER_EST_HEIGHT,
    avoidKeyboard: true,
  });

  const openQuickAdd = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (onRequireAuth) {
      onRequireAuth(e);
      return;
    }
    if (hideStepperDropdown) {
      // One-way quick add — no dropdown, no count. See the prop's doc.
      onAdjust(1);
      return;
    }
    if (quickAdd.isOpen) {
      quickAdd.close();
      return;
    }
    details.close();
    quickAdd.open(e);
  };

  const openDetails = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (onRequireAuth) {
      onRequireAuth(e);
      return;
    }
    if (details.isOpen) {
      details.close();
      return;
    }
    quickAdd.close();
    details.open(e);
  };

  // Inline mode: plain − count + row, no Quick Add text button or dropdown.
  if (inlineButtons) {
    return (
      <span className="collection-stepper collection-stepper--inline">
        <button
          type="button"
          className="collection-stepper-inline-minus"
          aria-label={`Remove one ${finishLabel} from collection`}
          title={disabled ? disabledTitle : undefined}
          disabled={disabled || quantity <= 0 || disableDecrement}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (onRequireAuth) { onRequireAuth(e); return; }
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
          <RollingCount value={quantity} />
        </span>
        <button
          type="button"
          className="collection-stepper-inline-plus"
          aria-label={`Add one ${finishLabel} to collection`}
          title={disabled ? disabledTitle : undefined}
          disabled={disabled}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (onRequireAuth) { onRequireAuth(e); return; }
            onAdjust(1);
          }}
        >
          +
        </button>
      </span>
    );
  }

  return (
    <span className={`collection-stepper${hideStepperDropdown ? " collection-stepper--spaced" : ""}`}>
      <button
        type="button"
        className="collection-stepper-quickadd-btn"
        aria-haspopup={hideStepperDropdown ? undefined : "dialog"}
        aria-expanded={hideStepperDropdown ? undefined : quickAdd.isOpen}
        title={disabled ? disabledTitle : undefined}
        disabled={disabled}
        onClick={openQuickAdd}
      >
        <IconPlus size={13} className="collection-stepper-quickadd-icon" aria-hidden />
        {quickAddLabel}{!hideStepperDropdown && quantity > 0 ? ` (${quantity})` : ""}
      </button>
      {onAddWithPrice && (
        <button
          type="button"
          className="collection-stepper-details-btn"
          aria-haspopup="dialog"
          aria-expanded={details.isOpen}
          title={disabled ? disabledTitle : undefined}
          disabled={disabled}
          onClick={openDetails}
        >
          Add with details
        </button>
      )}
      {!hideStepperDropdown && (
        <AnchoredPopover
          pos={quickAdd.pos}
          popRef={quickAdd.ref}
          className="db-price-popover collection-stepper-dropdown"
          ariaLabel={`Adjust quantity for ${finishLabel}`}
        >
          <QuickAddDropdownBody
            quantity={quantity}
            finishLabel={finishLabel}
            disabled={disabled}
            disableDecrement={disableDecrement}
            onAdjust={onAdjust}
          />
        </AnchoredPopover>
      )}
      {onAddWithPrice && (
        <AnchoredPopover
          pos={details.pos}
          popRef={details.ref}
          className="db-price-popover"
          ariaLabel="Log price paid"
        >
          <AddPricePopoverBody
            onSkip={(qty) => {
              details.close();
              onAddWithPrice({ quantity: qty, priceCents: null, acquiredAt: new Date().toISOString().slice(0, 10) });
            }}
            onAdd={(opts) => {
              details.close();
              onAddWithPrice(opts);
            }}
          />
        </AnchoredPopover>
      )}
    </span>
  );
}
