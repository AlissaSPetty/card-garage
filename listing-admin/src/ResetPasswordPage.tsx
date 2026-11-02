import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "./supabaseClient";
import { friendlyError, validateNewPassword } from "./authErrors";
import { publicAppOrigin } from "./nativePlatform";
import { type Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";

interface Props {
  theme: Theme;
  setTheme: (t: Theme) => void;
}

/**
 * Reached via the recovery email link, or landed on cold (bookmarked, expired,
 * link clicked twice). The route is deliberately public — App.tsx forbids
 * RequireSession here because the link itself is what establishes the session —
 * so the guard lives in this page.
 *
 * `supabaseClient.ts` passes no auth options, so supabase-js runs its default
 * IMPLICIT flow (not PKCE). That determines how each arrival is detected:
 *
 * - Valid link → `#access_token=…&type=recovery`. supabase-js exchanges it,
 *   CLEARS the hash, then emits PASSWORD_RECOVERY on a macrotask.
 * - Expired/used link → `#error=access_denied&error_code=otp_expired&…`.
 *   supabase-js creates no session, emits no event, and LEAVES the hash intact.
 *
 * Hence: read the hash synchronously on first render (race-free on the error
 * path, where it is never cleared), and resolve everything else with a single
 * `getSession()` — which awaits supabase-js's internal initializePromise and so
 * deterministically settles after the URL exchange. No polling, no listener.
 */
type Phase = "verifying" | "ready" | "invalid" | "done";

export default function ResetPasswordPage({ theme, setTheme }: Props) {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<Phase>("verifying");

  // Captured on first render, before any effect can run.
  const [urlErrorCode] = useState(() => {
    const hash = window.location.hash.replace(/^#/, "");
    const params = new URLSearchParams(hash);
    return params.get("error_code") ?? params.get("error");
  });
  const [hadRecoveryHash] = useState(() =>
    /access_token=|type=recovery/.test(window.location.hash),
  );

  // Resend-a-link state for the invalid panel.
  const [resendEmail, setResendEmail] = useState("");
  const [resendSent, setResendSent] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);

  useEffect(() => {
    if (urlErrorCode) {
      setPhase("invalid");
      return;
    }
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (alive) setPhase(data.session ? "ready" : "invalid");
    });
    return () => {
      alive = false;
    };
  }, [urlErrorCode]);

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);

    const invalid = validateNewPassword(password, confirmPassword);
    if (invalid) {
      setError(invalid);
      return;
    }

    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.updateUser({ password });
      if (authError) {
        setError(friendlyError(authError.message, (authError as { code?: string }).code));
      } else {
        setPhase("done");
      }
    } finally {
      setBusy(false);
    }
  }

  async function resend(ev: React.FormEvent) {
    ev.preventDefault();
    setResendError(null);

    if (!resendEmail.trim()) {
      setResendError("Please enter your email address.");
      return;
    }

    setResendBusy(true);
    try {
      const { error: authError } = await supabase.auth.resetPasswordForEmail(resendEmail, {
        redirectTo: `${publicAppOrigin()}/reset-password`,
      });
      if (authError) {
        setResendError(
          friendlyError(authError.message, (authError as { code?: string }).code),
        );
      } else {
        setResendSent(true);
      }
    } finally {
      setResendBusy(false);
    }
  }

  return (
    <div className="app-shell app-shell--auth">
      <div className="auth-toolbar">
        <ThemeToggle theme={theme} setTheme={setTheme} />
      </div>

      <h1 className="app-title">Card Garage</h1>

      {phase === "verifying" && (
        <section>
          <div className="app-loading-spinner" aria-hidden="true" />
          <p className="text-muted">
            {hadRecoveryHash ? "Verifying your link…" : "Checking your session…"}
          </p>
        </section>
      )}

      {phase === "invalid" &&
        (resendSent ? (
          <section className="auth-check-email">
            <h2>Check your email</h2>
            <p>
              We sent a password reset link to <strong>{resendEmail}</strong>.
            </p>
            <p className="text-muted">
              Click the link in the email to set a new password. The link expires after 1
              hour.
            </p>
          </section>
        ) : (
          <section className="auth-check-email">
            <h2>This reset link is invalid or has expired</h2>
            <p className="text-muted">
              Reset links can only be used once, and expire after 1 hour. Enter your email
              and we'll send a fresh one.
            </p>
            <form onSubmit={resend} noValidate>
              <label htmlFor="reset-resend-email">Email</label>
              <input
                id="reset-resend-email"
                type="email"
                value={resendEmail}
                onChange={(e) => setResendEmail(e.target.value)}
                required
                autoComplete="email"
                autoFocus
              />
              <button type="submit" disabled={resendBusy}>
                {resendBusy ? "Sending…" : "Send a new reset link"}
              </button>
            </form>

            {resendError && (
              <p className="error" role="alert">
                {resendError}
              </p>
            )}

            <p className="auth-switch-mode">
              <button type="button" className="link-button" onClick={() => navigate("/auth")}>
                Back to sign in
              </button>
            </p>
          </section>
        ))}

      {phase === "done" && (
        <section className="auth-check-email">
          <h2>Password updated</h2>
          <p>Your password has been changed.</p>
          <button type="button" onClick={() => navigate("/")}>
            Continue to dashboard
          </button>
        </section>
      )}

      {phase === "ready" && (
        <section>
          <h2>Set a new password</h2>
          <form onSubmit={submit} noValidate>
            <label htmlFor="reset-password">New password</label>
            <input
              id="reset-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="new-password"
              autoFocus
            />

            <label htmlFor="reset-password-confirm">Confirm password</label>
            <input
              id="reset-password-confirm"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              autoComplete="new-password"
            />

            <button type="submit" disabled={busy}>
              {busy ? "Updating…" : "Update password"}
            </button>
          </form>

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
