import { useState } from "react";
import { supabase } from "./supabaseClient";
import { type Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";

type AuthMode = "request-link" | "check-email";

interface Props {
  theme: Theme;
  setTheme: (t: Theme) => void;
}

const ERROR_MAP: Record<string, string> = {
  "For security purposes, you can only request this after":
    "You requested a link recently — please wait a minute before trying again.",
  "Unable to validate email address: invalid format":
    "Please enter a valid email address.",
  "Signups not allowed for otp":
    "Sign-ups are not available right now. Please contact support.",
};

function friendlyError(raw: string): string {
  for (const [key, msg] of Object.entries(ERROR_MAP)) {
    if (raw.includes(key)) return msg;
  }
  return raw;
}

export default function AuthPage({ theme, setTheme }: Props) {
  const [mode, setMode] = useState<AuthMode>("request-link");
  const [email, setEmail] = useState("");
  const [tosChecked, setTosChecked] = useState(false);
  const [tosError, setTosError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function requestLink(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);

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
        options: { emailRedirectTo: window.location.origin },
      });

      if (authError) {
        setError(friendlyError(authError.message));
      } else {
        setMode("check-email");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell app-shell--auth">
      <div className="auth-toolbar">
        <ThemeToggle theme={theme} setTheme={setTheme} />
      </div>

      <h1 className="app-title">Card Garage</h1>

      {mode === "request-link" && (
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
                <a href="/legal/TERMS_OF_SERVICE.md" target="_blank" rel="noopener noreferrer">
                  Terms of Service
                </a>{" "}
                and{" "}
                <a href="/legal/PRIVACY_POLICY.md" target="_blank" rel="noopener noreferrer">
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

      {mode === "check-email" && (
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
              setMode("request-link");
              setError(null);
            }}
          >
            Send a new link
          </button>
        </section>
      )}
    </div>
  );
}
