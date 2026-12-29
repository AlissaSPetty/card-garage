import { useState } from "react";
import { supabase } from "../supabaseClient";
import { Btn, Field } from "../ui";
import { friendlyError, validateNewPassword } from "../authErrors";
import PasswordFields from "./PasswordFields";

/**
 * Change-password form, shown in a sheet. Serves both a first-time set (magic-link account, no current password) and a later change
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
  const [nonce, setNonce] = useState("");
  const [needsNonce, setNeedsNonce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
          "To check it’s you, we’ve emailed a 6-digit code. Enter it below and save again.",
        );
        return;
      }
      setError(friendlyError(authError.message, code));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <PasswordFields
        password={password}
        confirm={confirm}
        onPassword={setPassword}
        onConfirm={setConfirm}
        revealable
        autoFocus
      />

      {needsNonce && (
        <Field
          label="6-digit code"
          inputMode="numeric"
          value={nonce}
          onChange={(e) => setNonce(e.target.value)}
          autoComplete="one-time-code"
          placeholder="From your email"
          hint="We only ask for a code if you signed in a while ago."
          autoFocus
          required
        />
      )}

      {notice && (
        <p className="cx-hint" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="cx-error" role="alert">
          {error}
        </p>
      )}

      <Btn type="submit" block busy={busy}>
        {busy ? "Saving…" : "Save new password"}
      </Btn>
      <Btn variant="quiet" block onClick={onCancel}>
        Cancel
      </Btn>
    </form>
  );
}
