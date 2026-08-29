import { useState } from "react";
import { supabase } from "../supabaseClient";
import { friendlyError } from "../authErrors";
import { Button } from "../ui";
import { IconClose } from "../ui/icons";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Inline change-email editor (design 1b · CHANGE EMAIL). Email is a sign-in
 * credential, so this is high-sensitivity: GoTrue emails a confirmation link to
 * the NEW address and the current email keeps working until it's clicked. We
 * never write the address directly — updateUser({ email }) starts the confirm
 * flow and returns; the pending banner reflects that.
 */
export default function ChangeEmailEditor({
  currentEmail,
  onCancel,
}: {
  currentEmail: string;
  onCancel: () => void;
}) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  async function send(target: string) {
    setBusy(true);
    setError(null);
    try {
      const { error: authError } = await supabase.auth.updateUser({ email: target });
      if (authError) {
        setError(friendlyError(authError.message, (authError as { code?: string }).code));
        return;
      }
      setPending(target);
    } finally {
      setBusy(false);
    }
  }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const target = email.trim();
    if (!EMAIL_RE.test(target)) {
      setError("Please enter a valid email address.");
      return;
    }
    if (target.toLowerCase() === currentEmail.toLowerCase()) {
      setError("That's already your email address.");
      return;
    }
    await send(target);
  }

  if (pending) {
    return (
      <div className="cg-set-pending" role="status">
        <span className="cg-set-pending-icon" aria-hidden>◔</span>
        <span>
          Pending — confirmation sent to{" "}
          <span className="cg-set-mono">{pending}</span>. Your current email stays
          active until you click it.{" "}
          <button
            type="button"
            className="cg-set-linkbtn"
            onClick={() => send(pending)}
            disabled={busy}
          >
            Resend
          </button>
        </span>
      </div>
    );
  }

  return (
    <form className="cg-set-editor cg-set-editor--accent" onSubmit={submit} noValidate>
      <label className="cg-set-field-label" htmlFor="set-email-new">
        New email address
      </label>
      <div className="cg-set-input-wrap cg-set-input-wrap--focus">
        <input
          id="set-email-new"
          className="cg-set-input"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          autoFocus
          required
        />
      </div>

      <div className="cg-set-callout">
        <span className="cg-set-callout-icon" aria-hidden>✉</span>
        <span>
          We'll send a confirmation link to the new address. Your current email stays
          active until you click it.
        </span>
      </div>

      {error && (
        <p className="cg-set-error" role="alert">
          {error}
        </p>
      )}

      <div className="cg-set-editor-actions">
        <Button family="set" variant="ghost" onClick={onCancel} aria-label="Cancel" title="Cancel" className="cg-set-icon-btn">
          <IconClose size={15} aria-hidden />
        </Button>
        <Button family="set" variant="primary" type="submit" disabled={busy}>
          {busy ? "Sending…" : "Send confirmation"}
        </Button>
      </div>
    </form>
  );
}
