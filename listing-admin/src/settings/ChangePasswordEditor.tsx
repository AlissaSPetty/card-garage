import { useState } from "react";
import { supabase } from "../supabaseClient";
import { Button } from "../ui";
import { IconEye, IconEyeOff, IconClose } from "../ui/icons";
import {
  friendlyError,
  validateNewPassword,
  MIN_PASSWORD_LENGTH,
} from "../authErrors";
import { passwordStrength } from "./settingsModel";

/**
 * Inline change-password card (design 1b · CHANGE PASSWORD). Serves both a
 * first-time set (magic-link account, no current password) and a later change
 * with one form — the app never looks up which case it is (no-enumeration
 * constraint, docs/FRONTEND.md), so there is no "current password" field: proof
 * of recency comes from GoTrue's reauthentication nonce when it asks for it.
 *
 * secure_password_change=true (config.toml) means updateUser({password}) may be
 * refused for a session that hasn't authenticated recently. We try the direct
 * call and escalate to the emailed nonce only when GoTrue says so — correct for
 * both the has-password and no-password cases.
 */
export default function ChangePasswordEditor({
  onDone,
  onCancel,
}: {
  onDone: () => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [nonce, setNonce] = useState("");
  const [needsNonce, setNeedsNonce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const strength = passwordStrength(password);
  const confirmMatches = confirm.length > 0 && confirm === password;

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);
    setNotice(null);

    const invalid = validateNewPassword(password, confirm);
    if (invalid) {
      setError(invalid);
      return;
    }
    if (needsNonce && !nonce.trim()) {
      setError("Please enter the 6-digit code we emailed you.");
      return;
    }

    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.updateUser(
        needsNonce ? { password, nonce: nonce.trim() } : { password },
      );
      if (!authError) {
        onDone();
        return;
      }
      const code = (authError as { code?: string }).code;
      if (!needsNonce && code === "reauthentication_needed") {
        const { error: reauthError } = await supabase.auth.reauthenticate();
        if (reauthError) {
          setError(
            friendlyError(reauthError.message, (reauthError as { code?: string }).code),
          );
          return;
        }
        setNeedsNonce(true);
        setNotice(
          "For security, confirm it's you — we've emailed a 6-digit code. Enter it below and save again.",
        );
        return;
      }
      setError(friendlyError(authError.message, code));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="cg-set-editor" onSubmit={submit} noValidate>
      <label className="cg-set-field-label" htmlFor="set-pw-new">
        New password
      </label>
      <div className="cg-set-input-wrap">
        <input
          id="set-pw-new"
          className="cg-set-input"
          type={show ? "text" : "password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          autoFocus
          required
        />
        <button
          type="button"
          className="cg-set-input-affordance"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? "Hide password" : "Show password"}
          aria-pressed={show}
          title={show ? "Hide password" : "Show password"}
        >
          {show ? <IconEyeOff size={16} aria-hidden /> : <IconEye size={16} aria-hidden />}
        </button>
      </div>

      {password.length > 0 && (
        <div className="cg-set-strength" aria-hidden={false}>
          <div className="cg-set-strength-bar">
            {[0, 1, 2, 3].map((i) => (
              <i
                key={i}
                className={
                  "cg-set-strength-seg" +
                  (i < strength.score ? ` is-on s${strength.score}` : "")
                }
              />
            ))}
          </div>
          <span className={`cg-set-strength-label s${strength.score}`}>
            {strength.label}
          </span>
        </div>
      )}

      <label className="cg-set-field-label" htmlFor="set-pw-confirm">
        Confirm new password
      </label>
      <div className="cg-set-input-wrap">
        <input
          id="set-pw-confirm"
          className="cg-set-input"
          type={show ? "text" : "password"}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          required
        />
        {confirmMatches && <span className="cg-set-input-ok" aria-hidden>✓</span>}
      </div>

      {needsNonce && (
        <>
          <label className="cg-set-field-label" htmlFor="set-pw-nonce">
            6-digit code
          </label>
          <div className="cg-set-input-wrap">
            <input
              id="set-pw-nonce"
              className="cg-set-input"
              type="text"
              inputMode="numeric"
              value={nonce}
              onChange={(e) => setNonce(e.target.value)}
              autoComplete="one-time-code"
              autoFocus
              required
            />
          </div>
        </>
      )}

      <p className="cg-set-hint">
        At least {MIN_PASSWORD_LENGTH} characters with a number or symbol. You'll be
        signed out of other devices.
      </p>

      {notice && (
        <p className="cg-set-notice" role="status">
          {notice}
        </p>
      )}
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
          {busy ? "Saving…" : "Update password"}
        </Button>
      </div>
    </form>
  );
}
