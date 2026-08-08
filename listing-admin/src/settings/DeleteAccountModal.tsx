import { useState } from "react";

/**
 * Delete-account confirm modal (design 1b · DELETE ACCOUNT). Destructive and
 * irreversible; the DELETE FOREVER button stays disabled until the user types
 * the exact word DELETE. Copy states what is lost and that Stripe is cancelled
 * with no further charges (the edge function does both).
 */
export default function DeleteAccountModal({
  cardCount,
  sealedCount,
  isPaid,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  cardCount: number | null;
  sealedCount: number | null;
  isPaid: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  const armed = typed.trim().toUpperCase() === "DELETE";

  const holdings =
    cardCount != null
      ? `your collection of ${cardCount.toLocaleString("en-US")} cards${
          sealedCount ? ` + ${sealedCount} sealed` : ""
        }`
      : "your collection";

  return (
    <div className="cg-set-modal-backdrop" role="dialog" aria-modal="true" onClick={onCancel}>
      <div
        className="cg-set-modal cg-set-modal--danger"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cg-set-modal-body">
          <div className="cg-set-modal-title">Delete your account?</div>
          <p className="cg-set-modal-copy">
            This permanently removes {holdings}, all price alerts and history. We can't
            recover it.
            {isPaid && " Your subscription is cancelled with no further charges."}
          </p>

          <label className="cg-set-field-label cg-set-field-label--danger" htmlFor="set-del">
            Type <span className="cg-set-mono">DELETE</span> to confirm
          </label>
          <div className="cg-set-input-wrap cg-set-input-wrap--danger">
            <input
              id="set-del"
              className="cg-set-input"
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoFocus
            />
          </div>

          {error && (
            <p className="cg-set-error" role="alert">
              {error}
            </p>
          )}

          <div className="cg-set-editor-actions">
            <button
              type="button"
              className="cg-set-btn cg-set-btn--ghost"
              onClick={onCancel}
            >
              Keep my account
            </button>
            <button
              type="button"
              className="cg-set-btn cg-set-btn--danger"
              disabled={!armed || busy}
              onClick={onConfirm}
            >
              {busy ? "Deleting…" : "Delete forever"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
