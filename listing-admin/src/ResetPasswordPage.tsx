import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "./supabaseClient";
import { friendlyError, validateNewPassword } from "./authErrors";
import { publicAppOrigin } from "./nativePlatform";
import { type Theme } from "./theme";
import AuthShell from "./AuthShell";
import PasswordFields from "./settings/PasswordFields";
import { Btn, Field, Skeleton } from "./ui";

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

  const shell = { theme, setTheme };
  const toSignIn = (
    <Btn variant="quiet" block onClick={() => navigate("/auth")}>
      Back to sign in
    </Btn>
  );

  if (phase === "done") {
    return (
      <AuthShell
        {...shell}
        fan="above"
        title="Your password is changed"
        sub="You’re signed in on this device."
      >
        <Btn onClick={() => navigate("/")}>Go to Card Garage</Btn>
      </AuthShell>
    );
  }

  if (phase === "invalid") {
    if (resendSent) {
      return (
        <AuthShell
          {...shell}
          title="Check your email"
          sub={
            <>
              We sent a password reset link to <strong>{resendEmail}</strong>. It works for 1 hour.
            </>
          }
        >
          {toSignIn}
        </AuthShell>
      );
    }
    return (
      <AuthShell
        {...shell}
        title="This link doesn’t work anymore"
        sub="Reset links work once, for 1 hour. Enter your email and we’ll send a new one."
      >
        <form onSubmit={resend} noValidate>
          <Field
            label="Email"
            type="email"
            value={resendEmail}
            onChange={(e) => setResendEmail(e.target.value)}
            required
            autoComplete="email"
            placeholder="you@example.com"
          />
          {resendError && (
            <p className="cx-error" role="alert">
              {resendError}
            </p>
          )}
          <Btn type="submit" block busy={resendBusy}>
            {resendBusy ? "Sending…" : "Send a new link"}
          </Btn>
        </form>
        {toSignIn}
      </AuthShell>
    );
  }

  return (
    <AuthShell
      {...shell}
      title="Set a new password"
      sub={phase === "ready" ? "This opens from the link in your email." : undefined}
    >
      {phase === "verifying" ? (
        <>
          <p className="cx-sub" role="status">
            {hadRecoveryHash ? "Verifying your link…" : "Checking your session…"}
          </p>
          <Skeleton height={50} />
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <PasswordFields
            password={password}
            confirm={confirmPassword}
            onPassword={setPassword}
            onConfirm={setConfirmPassword}
            autoFocus
          />
          {error && (
            <p className="cx-error" role="alert">
              {error}
            </p>
          )}
          <Btn type="submit" block busy={busy}>
            {busy ? "Saving…" : "Save new password"}
          </Btn>
        </form>
      )}
    </AuthShell>
  );
}
