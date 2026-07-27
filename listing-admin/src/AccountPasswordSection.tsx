import { useState } from "react";
import { supabase } from "./supabaseClient";
import { friendlyError, validateNewPassword } from "./authErrors";

/**
 * The `/settings` password section. Serves BOTH first-time set (a magic-link
 * account that has never had a password) and a later change — the copy is
 * deliberately neutral because the app never looks up which case it is. Asking
 * the server "does this account have a password?" would be an account-existence
 * oracle; see the no-enumeration constraint in docs/FRONTEND.md.
 *
 * `secure_password_change = true` in supabase/config.toml means GoTrue may
 * refuse `updateUser({ password })` for a session that hasn't authenticated
 * recently. A magic-link user has no current password to re-verify, so the only
 * available proof is GoTrue's reauthentication nonce. Rather than guess which
 * branch fires, try the direct call and escalate to the nonce only if asked —
 * correct either way.
 */
export default function AccountPasswordSection() {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [nonce, setNonce] = useState("");
  const [needsNonce, setNeedsNonce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);
    setNotice(null);

    const invalid = validateNewPassword(password, confirmPassword);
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
        setDone(true);
        setPassword("");
        setConfirmPassword("");
        setNonce("");
        setNeedsNonce(false);
        return;
      }

      const code = (authError as { code?: string }).code;
      if (!needsNonce && code === "reauthentication_needed") {
        // GoTrue wants proof of a recent login. Ask it to email a code, then
        // re-submit the same password with the nonce attached.
        const { error: reauthError } = await supabase.auth.reauthenticate();
        if (reauthError) {
          setError(
            friendlyError(reauthError.message, (reauthError as { code?: string }).code),
          );
          return;
        }
        setNeedsNonce(true);
        setNotice(
          "For security, confirm it's you — we've emailed you a 6-digit code. Enter it below and save again.",
        );
        return;
      }

      setError(friendlyError(authError.message, code));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="billing-card">
        <h2>Password</h2>
        <p className="success" role="status">
          Your password has been saved. You can now sign in with it.
        </p>
        <button type="button" className="secondary" onClick={() => setDone(false)}>
          Change it again
        </button>
      </div>
    );
  }

  return (
    <div className="billing-card">
      <h2>Password</h2>
      <p className="text-muted">
        Set the password you use to sign in, or change the one you have. If you've only
        ever signed in with a magic link, this is how you add one.
      </p>

      <form onSubmit={submit} noValidate>
        <label htmlFor="settings-password">New password</label>
        <input
          id="settings-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="new-password"
        />

        <label htmlFor="settings-password-confirm">Confirm password</label>
        <input
          id="settings-password-confirm"
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
          autoComplete="new-password"
        />

        {needsNonce && (
          <>
            <label htmlFor="settings-password-nonce">6-digit code</label>
            <input
              id="settings-password-nonce"
              type="text"
              inputMode="numeric"
              value={nonce}
              onChange={(e) => setNonce(e.target.value)}
              required
              autoComplete="one-time-code"
              autoFocus
            />
          </>
        )}

        <button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save password"}
        </button>
      </form>

      {notice && (
        <p className="text-muted" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
