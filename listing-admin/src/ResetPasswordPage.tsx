import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "./supabaseClient";
import { type Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";

interface Props {
  theme: Theme;
  setTheme: (t: Theme) => void;
}

// Reached either via the AuthPage "Forgot password?" email link (which
// establishes a temporary recovery session before this page mounts, per
// supabase-js's detectSessionInUrl) or by an already-signed-in user
// navigating here directly. Either way `supabase.auth.updateUser` operates
// on whatever session is current.
export default function ResetPasswordPage({ theme, setTheme }: Props) {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);

    if (!password) {
      setError("Please enter a new password.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.updateUser({ password });
      if (authError) {
        setError(authError.message);
      } else {
        setDone(true);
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

      {done ? (
        <section className="auth-check-email">
          <h2>Password updated</h2>
          <p>Your password has been changed.</p>
          <button type="button" onClick={() => navigate("/")}>
            Continue to dashboard
          </button>
        </section>
      ) : (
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

          {error && <p className="error">{error}</p>}
        </section>
      )}
    </div>
  );
}
