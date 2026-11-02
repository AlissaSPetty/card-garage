import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "./supabaseClient";
import { sanitizeNextPath } from "./authRedirect";
import { isNativeApp, publicAppOrigin } from "./nativePlatform";
import { friendlyError, validateNewPassword, MIN_PASSWORD_LENGTH } from "./authErrors";
import { passwordStrength } from "./settings/settingsModel";
import { type Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";

type AuthMethod = "magic-link" | "password";
type MagicLinkMode = "request-link" | "check-email";
type PasswordMode = "sign-in" | "sign-up" | "check-email" | "forgot-password" | "reset-link-sent";

interface Props {
  theme: Theme;
  setTheme: (t: Theme) => void;
}

// Legal doc links (2026-07-15, audit #4): the rendered pages live on the
// public-pages satellite (/terms, /privacy) — absolute when
// VITE_PUBLIC_SITE_URL is set, same pattern as SoldTrustMeter's
// PRICE_METHODOLOGY_URL. Unset (dev), fall back to the raw markdown copies
// served from listing-admin/public/legal/.
const PUBLIC_SITE = (import.meta.env.VITE_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
const TERMS_URL = PUBLIC_SITE ? `${PUBLIC_SITE}/terms` : "/legal/TERMS_OF_SERVICE.md";
const PRIVACY_URL = PUBLIC_SITE ? `${PUBLIC_SITE}/privacy` : "/legal/PRIVACY_POLICY.md";

export default function AuthPage({ theme, setTheme }: Props) {
  // Mounted at /auth (public routing shell, 2026-07-16). ?next= is where the
  // visitor was when they hit a sign-in wall; App.tsx's AuthRoute Navigates
  // there once a session lands. Email flows must round-trip it through
  // emailRedirectTo so the emailed link comes back to /auth?next=… (requires
  // the <origin>/** entry in Supabase Auth's redirect-URL allowlist).
  // publicAppOrigin(): in the iOS app the current origin is capacitor://localhost,
  // which must never be sent — native emails point at the production web app.
  const [searchParams] = useSearchParams();
  const nextPath = sanitizeNextPath(searchParams.get("next"));
  const origin = publicAppOrigin();
  const emailRedirectTo =
    nextPath === "/"
      ? `${origin}/auth`
      : `${origin}/auth?next=${encodeURIComponent(nextPath)}`;

  // In the iOS app a magic link can only complete in the system browser (it
  // points at the web app — there are no Universal Links yet, docs/IOS.md), so
  // it would sign the user in THERE, not here. Native offers password sign-in
  // only; confirmation/reset emails still work, they just finish in a browser.
  const native = isNativeApp();
  const [authMethod, setAuthMethod] = useState<AuthMethod>(native ? "password" : "magic-link");

  const [magicLinkMode, setMagicLinkMode] = useState<MagicLinkMode>("request-link");
  const [passwordMode, setPasswordMode] = useState<PasswordMode>("sign-in");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [tosChecked, setTosChecked] = useState(false);
  const [tosError, setTosError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Shown after ANY failed password sign-in — never the result of asking the
  // server whether this email has a password. Keeping it unconditional is what
  // preserves GoTrue's property that wrong-password and no-password-set are
  // indistinguishable from outside.
  const [showPasswordHelp, setShowPasswordHelp] = useState(false);

  /** Clear both error surfaces on any mode/method transition. */
  function clearErrors() {
    setError(null);
    setShowPasswordHelp(false);
  }

  function switchAuthMethod(next: AuthMethod) {
    setAuthMethod(next);
    clearErrors();
    setTosError(false);
  }

  async function requestLink(ev: React.FormEvent) {
    ev.preventDefault();
    clearErrors();

    if (!email.trim()) {
      setError("Please enter your email address.");
      return;
    }

    if (!tosChecked) {
      setTosError(true);
      return;
    }

    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo },
      });

      if (authError) {
        setError(friendlyError(authError.message, (authError as { code?: string }).code));
      } else {
        setMagicLinkMode("check-email");
      }
    } finally {
      setBusy(false);
    }
  }

  async function requestPasswordReset(ev: React.FormEvent) {
    ev.preventDefault();
    clearErrors();

    if (!email.trim()) {
      setError("Please enter your email address.");
      return;
    }

    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${publicAppOrigin()}/reset-password`,
      });

      if (authError) {
        setError(friendlyError(authError.message, (authError as { code?: string }).code));
      } else {
        setPasswordMode("reset-link-sent");
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitPassword(ev: React.FormEvent) {
    ev.preventDefault();
    clearErrors();

    if (!email.trim()) {
      setError("Please enter your email address.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    if (passwordMode === "sign-up") {
      if (!tosChecked) {
        setTosError(true);
        return;
      }
      // Shared client-side rule (min length + match) — same copy the inline
      // hints show, and the same helper /settings + /reset-password use.
      const invalid = validateNewPassword(password, confirmPassword);
      if (invalid) {
        setError(invalid);
        return;
      }

      setBusy(true);
      try {
        const { error: authError } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo },
        });

        if (authError) {
          setError(friendlyError(authError.message, (authError as { code?: string }).code));
        } else {
          setPasswordMode("check-email");
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (authError) {
        setError(friendlyError(authError.message, (authError as { code?: string }).code));
        // Unconditional — see showPasswordHelp's declaration. A magic-link-only
        // account and a mistyped password produce the identical response here,
        // and the hint must not distinguish them.
        setShowPasswordHelp(true);
      }
      // On success, App.tsx's onAuthStateChange picks up the new session.
    } finally {
      setBusy(false);
    }
  }

  // Inline sign-up password guidance (issue #11). Purely presentational —
  // the authoritative gate is validateNewPassword() on submit.
  const strength = passwordStrength(password);
  const confirmMatches = confirmPassword.length > 0 && confirmPassword === password;

  return (
    <div className="app-shell app-shell--auth">
      <div className="auth-toolbar">
        <ThemeToggle theme={theme} setTheme={setTheme} />
      </div>

      <h1 className="app-title">Card Garage</h1>
      <p className="app-hero-tagline">Skip the estimate. See the trade.</p>

      <p className="auth-back-link">
        <Link to="/">← Back to browsing</Link>
      </p>

      {!native && (
        <div className="auth-method-toggle" role="tablist" aria-label="Sign-in method">
          <button
            type="button"
            role="tab"
            aria-selected={authMethod === "magic-link"}
            className={authMethod === "magic-link" ? "active" : ""}
            onClick={() => switchAuthMethod("magic-link")}
          >
            Magic Link
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authMethod === "password"}
            className={authMethod === "password" ? "active" : ""}
            onClick={() => switchAuthMethod("password")}
          >
            Password
          </button>
        </div>
      )}

      {authMethod === "magic-link" && magicLinkMode === "request-link" && (
        <section>
          <h2>Sign in</h2>
          <form onSubmit={requestLink} noValidate>
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              autoFocus
            />

            <div className="auth-tos-row">
              <input
                id="auth-tos"
                type="checkbox"
                checked={tosChecked}
                onChange={(e) => {
                  setTosChecked(e.target.checked);
                  if (e.target.checked) setTosError(false);
                }}
              />
              <label htmlFor="auth-tos" className="auth-tos-label">
                I agree to the{" "}
                <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">
                  Terms of Service
                </a>{" "}
                and{" "}
                <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
                  Privacy Policy
                </a>
              </label>
            </div>
            {tosError && (
              <p className="error auth-tos-error">
                Please accept the Terms of Service and Privacy Policy to continue.
              </p>
            )}

            <button type="submit" disabled={busy}>
              {busy ? "Sending…" : "Send me a sign-in link"}
            </button>
          </form>

          {error && <p className="error">{error}</p>}
        </section>
      )}

      {authMethod === "magic-link" && magicLinkMode === "check-email" && (
        <section className="auth-check-email">
          <h2>Check your email</h2>
          <p>We sent a sign-in link to <strong>{email}</strong>.</p>
          <p className="text-muted">
            Click the link in the email to access your dashboard. The link expires after 1 hour.
          </p>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setMagicLinkMode("request-link");
              clearErrors();
            }}
          >
            Send a new link
          </button>
        </section>
      )}

      {authMethod === "password" && (passwordMode === "sign-in" || passwordMode === "sign-up") && (
        <section>
          <h2>{passwordMode === "sign-up" ? "Create account" : "Sign in"}</h2>
          <form onSubmit={submitPassword} noValidate>
            <label htmlFor="auth-password-email">Email</label>
            <input
              id="auth-password-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              autoFocus
            />

            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete={passwordMode === "sign-up" ? "new-password" : "current-password"}
              aria-describedby={passwordMode === "sign-up" ? "auth-password-hint" : undefined}
            />

            {passwordMode === "sign-up" && (
              <>
                {password.length > 0 && (
                  <div className="auth-strength">
                    <div className="auth-strength-bar" aria-hidden="true">
                      {[0, 1, 2, 3].map((i) => (
                        <i
                          key={i}
                          className={
                            "auth-strength-seg" +
                            (i < strength.score ? ` is-on s${strength.score}` : "")
                          }
                        />
                      ))}
                    </div>
                    <span className={`auth-strength-label s${strength.score}`}>
                      {strength.label}
                    </span>
                  </div>
                )}
                <p id="auth-password-hint" className="auth-field-hint">
                  At least {MIN_PASSWORD_LENGTH} characters. A number or symbol makes it stronger.
                </p>
              </>
            )}

            {/* Suppressed while the post-failure hint is up — that panel carries
                its own "Forgot password?" and two of them on screen is noise. */}
            {passwordMode === "sign-in" && !showPasswordHelp && (
              <p className="auth-switch-mode">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setPasswordMode("forgot-password");
                    clearErrors();
                  }}
                >
                  Forgot password?
                </button>
              </p>
            )}

            {passwordMode === "sign-up" && (
              <>
                <label htmlFor="auth-password-confirm">Confirm password</label>
                <input
                  id="auth-password-confirm"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  autoComplete="new-password"
                  aria-describedby={confirmPassword.length > 0 ? "auth-password-match" : undefined}
                />

                {confirmPassword.length > 0 && (
                  <p
                    id="auth-password-match"
                    className={`auth-match ${confirmMatches ? "is-ok" : "is-bad"}`}
                    aria-live="polite"
                  >
                    {confirmMatches ? "✓ Passwords match" : "Passwords don't match yet"}
                  </p>
                )}

                <div className="auth-tos-row">
                  <input
                    id="auth-password-tos"
                    type="checkbox"
                    checked={tosChecked}
                    onChange={(e) => {
                      setTosChecked(e.target.checked);
                      if (e.target.checked) setTosError(false);
                    }}
                  />
                  <label htmlFor="auth-password-tos" className="auth-tos-label">
                    I agree to the{" "}
                    <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">
                      Terms of Service
                    </a>{" "}
                    and{" "}
                    <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
                      Privacy Policy
                    </a>
                  </label>
                </div>
                {tosError && (
                  <p className="error auth-tos-error">
                    Please accept the Terms of Service and Privacy Policy to continue.
                  </p>
                )}
              </>
            )}

            <button type="submit" disabled={busy}>
              {busy
                ? passwordMode === "sign-up" ? "Creating account…" : "Signing in…"
                : passwordMode === "sign-up" ? "Create account" : "Sign in"}
            </button>
          </form>

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

          {showPasswordHelp && passwordMode === "sign-in" && (
            <div className="auth-password-help">
              <p className="text-muted">
                Signed up with a magic link? You may not have a password yet — set one
                with <strong>Forgot password?</strong>
                {native ? "." : ", or sign in with a link instead."}
              </p>
              <p className="auth-switch-mode">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setPasswordMode("forgot-password");
                    clearErrors();
                  }}
                >
                  Forgot password?
                </button>
                {!native && (
                  <>
                    {" "}
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => switchAuthMethod("magic-link")}
                    >
                      Email me a sign-in link
                    </button>
                  </>
                )}
              </p>
            </div>
          )}

          <p className="auth-switch-mode">
            {passwordMode === "sign-up" ? (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setPasswordMode("sign-in");
                    clearErrors();
                    setTosError(false);
                  }}
                >
                  Sign in
                </button>
              </>
            ) : (
              <>
                Need an account?{" "}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setPasswordMode("sign-up");
                    clearErrors();
                    setTosError(false);
                  }}
                >
                  Create one
                </button>
              </>
            )}
          </p>
        </section>
      )}

      {authMethod === "password" && passwordMode === "forgot-password" && (
        <section>
          <h2>Reset your password</h2>
          <form onSubmit={requestPasswordReset} noValidate>
            <label htmlFor="auth-forgot-email">Email</label>
            <input
              id="auth-forgot-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              autoFocus
            />

            <button type="submit" disabled={busy}>
              {busy ? "Sending…" : "Send reset link"}
            </button>
          </form>

          {error && <p className="error">{error}</p>}

          <p className="auth-switch-mode">
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setPasswordMode("sign-in");
                clearErrors();
              }}
            >
              Back to sign in
            </button>
          </p>
        </section>
      )}

      {authMethod === "password" && passwordMode === "reset-link-sent" && (
        <section className="auth-check-email">
          <h2>Check your email</h2>
          <p>
            We sent a password reset link to <strong>{email}</strong>.
          </p>
          <p className="text-muted">
            {native
              ? "Open the link in the email to set a new password in your browser, then come back and sign in here. The link expires after 1 hour."
              : "Click the link in the email to set a new password. The link expires after 1 hour."}
          </p>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setPasswordMode("sign-in");
              clearErrors();
            }}
          >
            Back to sign in
          </button>
        </section>
      )}

      {authMethod === "password" && passwordMode === "check-email" && (
        <section className="auth-check-email">
          <h2>Check your email</h2>
          <p>We sent a confirmation link to <strong>{email}</strong>.</p>
          <p className="text-muted">
            Click the link in the email to confirm your account, then sign in with your password.
          </p>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setPasswordMode("sign-in");
              clearErrors();
            }}
          >
            Back to sign in
          </button>
        </section>
      )}
    </div>
  );
}
