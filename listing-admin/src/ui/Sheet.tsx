import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Btn } from "./Btn";
import { cx } from "./cx";
import { Field } from "./Field";
import { useModalLayer } from "./modalLayer";

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Right of the title: "Clear all", "5 of 5 used". */
  right?: ReactNode;
  /** Muted line under the title. */
  sub?: ReactNode;
  /** False while a save is running: Esc and the backdrop do nothing. */
  canClose?: boolean;
  className?: string;
  children?: ReactNode;
};

/**
 * Bottom sheet on phones, centred dialog from 700px. Portalled to <body>, so it
 * uses page colours even when opened from a Hero. Focus moves in and is trapped,
 * Esc and the backdrop close it, focus returns to the opener, the page is locked.
 * Focus starts on the sheet itself, so a phone keyboard does not pop up; put
 * `data-autofocus` on a control to start there instead.
 */
export function Sheet({ open, ...rest }: SheetProps) {
  if (!open) return null;
  return createPortal(<SheetPanel {...rest} />, document.body);
}

function SheetPanel({
  onClose,
  title,
  right,
  sub,
  canClose = true,
  className,
  children,
}: Omit<SheetProps, "open">) {
  const panelRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const pressedInside = useRef(false);
  const titleId = useId();
  useModalLayer(panelRef, onClose, { canClose });
  useKeyboardInset(scrimRef);

  return (
    <div
      ref={scrimRef}
      className="cx-scrim"
      // A text selection dragged out of the sheet must not close it.
      onMouseDown={(e) => {
        pressedInside.current = e.target !== e.currentTarget;
      }}
      onClick={(e) => {
        // React bubbles portal events: keep them out of the opener's handlers.
        e.stopPropagation();
        const inside = pressedInside.current;
        pressedInside.current = false;
        if (e.target === e.currentTarget && !inside && canClose) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx("cx-sheet", className)}
      >
        <div className="cx-sheet-head">
          <h2 id={titleId} className="cx-sheet-title">
            {title}
          </h2>
          {right != null && <span className="cx-head-right">{right}</span>}
        </div>
        {sub != null && <p className="cx-sub">{sub}</p>}
        {children}
        <button type="button" className="cx-sheet-close" disabled={!canClose} onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

/** Lift the sheet above the on-screen keyboard, which does not resize the page on iOS. */
function useKeyboardInset(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const hidden = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      ref.current?.style.setProperty("--cx-kb", `${Math.round(hidden)}px`);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [ref]);
}

/**
 * "Delete Eevee & friends?" Confirm on top, the way out below it. For something
 * that can't be undone pass `typedWord="DELETE"`: the button stays off until the
 * word is typed.
 */
export function ConfirmSheet({
  open,
  title,
  body,
  confirmLabel,
  busyLabel,
  cancelLabel = "Cancel",
  danger = false,
  typedWord,
  busy = false,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: ReactNode;
  body?: ReactNode;
  confirmLabel: string;
  busyLabel?: string;
  /** Say what happens: "Keep it", not "No". */
  cancelLabel?: string;
  /** Focus starts on the way out, so Enter can't confirm by accident. */
  danger?: boolean;
  typedWord?: string;
  busy?: boolean;
  error?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title} sub={body} canClose={!busy}>
      <ConfirmForm
        {...{ confirmLabel, busyLabel, cancelLabel, danger, typedWord, busy, error, onConfirm, onClose }}
      />
    </Sheet>
  );
}

// Its own component so the typed word clears each time the sheet opens.
function ConfirmForm({
  confirmLabel,
  busyLabel,
  cancelLabel,
  danger,
  typedWord,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  confirmLabel: string;
  busyLabel?: string;
  cancelLabel: string;
  danger: boolean;
  typedWord?: string;
  busy: boolean;
  error?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const ready = typedWord == null || typed.trim() === typedWord;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // React bubbles submit through portals: a form around the opener must not see it.
    e.stopPropagation();
    if (ready && !busy) onConfirm();
  };
  return (
    <form onSubmit={submit}>
      {typedWord != null && (
        <Field
          label={`Type ${typedWord} to confirm`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
      )}
      {error != null && (
        <p className="cx-error" role="alert">
          {error}
        </p>
      )}
      <Btn type="submit" block disabled={!ready} busy={busy}>
        {busy ? (busyLabel ?? confirmLabel) : confirmLabel}
      </Btn>
      <Btn
        variant="quiet"
        block
        disabled={busy}
        onClick={onClose}
        {...(danger && typedWord == null ? { "data-autofocus": "" } : {})}
      >
        {cancelLabel}
      </Btn>
    </form>
  );
}
