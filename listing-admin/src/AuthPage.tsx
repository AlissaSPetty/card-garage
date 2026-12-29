import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "./supabaseClient";
import { sanitizeNextPath } from "./authRedirect";
import { isNativeApp, publicAppOrigin } from "./nativePlatform";
import { ERROR_CODE_MAP, friendlyError, validateNewPassword } from "./authErrors";
import { type Theme } from "./theme";
import { pendingAddName } from "./addCard/pendingAdd";
import AuthShell from "./AuthShell";
import PasswordFields from "./settings/PasswordFields";
import { PRIVACY_URL, TERMS_URL } from "./settings/legal";
import { Btn, Checkbox, Field, Segmented } from "./ui";

type AuthMethod = "code" | "password";
type CodeMode = "request" | "enter";
type PasswordMode = "sign-in" | "sign-up" | "check-email" | "forgot-password" | "reset-link-sent";

interface Props {
  theme: Theme;
  setTheme: (t: Theme) => void;
}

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

  // An emailed 6-digit code is the default everywhere: it is typed where the
  // user already is, so it also works in the iOS app. The same email carries a
  // link, but with no Universal Links (docs/IOS.md) that link signs the user in
  // to the system browser, so native never mentions it.
  const native = isNativeApp();
  const signingUp = searchParams.get("mode") === "signup";
  const [authMethod, setAuthMethod] = useState<AuthMethod>(
    signingUp ? "password" : "code",
  );

  const [codeMode, setCodeMode] = useState<CodeMode>("request");
  const [code, setCode] = useState("");
  const [passwordMode, setPasswordMode] = useState<PasswordMode>(
    signingUp ? "sign-up" : "sign-in",
  );

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [tosChecked, setTosChecked] = useState(false);
  const [tosError, setTosError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);
  // Shown after ANY failed password sign-in — never the result of asking the
  // server whether this email has a password. Keeping it unconditional is what
  // preserves GoTrue's property that wrong-password and no-password-set are
  // indistinguishable from outside.
  const [showPasswordHelp, setShowPasswordHelp] = useState(false);
  const [wanted] = useState(() => pendingAddName());

  /** Clear both error surfaces on any mode/method transition. */
  function clearErrors() {
    setError(null);
    setShowPasswordHelp(false);
    setResent(false);
  }

  function switchAuthMethod(next: AuthMethod) {
    setAuthMethod(next);
    clearErrors();
    setTosError(false);
  }

  function switchPasswordMode(next: PasswordMode) {
    setPasswordMode(next);
    clearErrors();
    setTosError(false);
  }

  function fail(authError: { message: string }) {
    setError(friendlyError(authError.message, (authError as { code?: string }).code));
  }

  async function sendCode(): Promise<boolean> {
    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo },
      });
      if (authError) fail(authError);
      return !authError;
    } finally {
      setBusy(false);
    }
  }

  async function requestCode(ev: React.FormEvent) {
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

    if (await sendCode()) {
      setCode("");
      setCodeMode("enter");
    }
  }

  async function resendCode() {
    clearErrors();
    if (await sendCode()) {
      setCode(""); // the new code replaces the old one
      setResent(true);
    }
  }

  async function submitCode(ev: React.FormEvent) {
    ev.preventDefault();
    clearErrors();

    // Pasted codes can carry spaces or a dash.
    const token = code.replace(/\D/g, "");
    if (!token) {
      setError("Please enter the 6-digit code we emailed you.");
      return;
    }

    setBusy(true);
    try {
      // "email" covers both a returning user and a brand-new address.
      const { error: authError } = await supabase.auth.verifyOtp({
        email,
        token,
        type: "email",
      });
      if (authError) {
        // The shared otp_expired copy talks about a link; this is a code.
        if ((authError as { code?: string }).code === "otp_expired") {
          setError(ERROR_CODE_MAP.reauthentication_not_valid);
        } else fail(authError);
      }
      // On success, App.tsx's onAuthStateChange picks up the new session.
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

      if (authError) fail(authError);
      else setPasswordMode("reset-link-sent");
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
      // Shared client-side rule (min length + match), also used by /settings
      // and /reset-password.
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

        if (authError) fail(authError);
        else setPasswordMode("check-email");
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
        fail(authError);
        // Unconditional — see showPasswordHelp's declaration. A code-only
        // account and a mistyped password produce the identical response here,
        // and the hint must not distinguish them.
        setShowPasswordHelp(true);
      }
      // On success, App.tsx's onAuthStateChange picks up the new session.
    } finally {
      setBusy(false);
    }
  }

  const errorLine = error && (
    <p className="cx-error" role="alert">
      {error}
    </p>
  );

  const wantedLine = wanted && (
    <p className="ac-wanted">We’ll add {wanted} once you’re in.</p>
  );

  const terms = (
    <>
      <Checkbox
        checked={tosChecked}
        onChange={(checked) => {
          setTosChecked(checked);
          if (checked) setTosError(false);
        }}
      >
        I agree to the{" "}
        <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">
          Terms of Service
        </a>{" "}
        and{" "}
        <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
          Privacy Policy
        </a>
      </Checkbox>
      {tosError && (
        <p className="cx-error" role="alert">
          Please accept the Terms of Service and Privacy Policy to continue.
        </p>
      )}
    </>
  );

  const emailField = (
    <Field
      label="Email"
      type="email"
      value={email}
      onChange={(e) => setEmail(e.target.value)}
      required
      autoComplete="email"
      placeholder="you@example.com"
    />
  );

  const browse = (
    <Btn variant="quiet" block to="/">
      Look around without signing in
    </Btn>
  );

  const methodPicker = (
    <Segmented
      label="Sign-in method"
      className="ac-method"
      value={authMethod}
      onChange={switchAuthMethod}
      options={[
        { value: "code", label: "Email code" },
        { value: "password", label: "Password" },
      ]}
    />
  );

  const shell = { theme, setTheme };
  const signInShell = {
    ...shell,
    title: "Skip the estimate. See the trade.",
    sub: "Tuned for accuracy, not hype.",
    fan: "below" as const,
  };

  if (authMethod === "code") {
    if (codeMode === "enter") {
      return (
        <AuthShell
          {...shell}
          fan="above"
          title="Check your email"
          sub={
            <>
              We sent a 6-digit code to <strong>{email}</strong>. It works for 1 hour.
            </>
          }
        >
          {wantedLine}
          <form onSubmit={submitCode} noValidate>
            <Field
              label="6-digit code"
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="one-time-code"
              hint={native ? undefined : "The link in the email works too."}
              autoFocus
              required
            />
            {errorLine}
            <Btn type="submit" block busy={busy}>
              Sign in
            </Btn>
          </form>
          <Btn variant="outline" disabled={busy} onClick={() => void resendCode()}>
            Send a new code
          </Btn>
          {resent && (
            <p className="cx-hint ac-center" role="status">
              Sent. Check your email again.
            </p>
          )}
          <Btn
            variant="quiet"
            block
            onClick={() => {
              setCodeMode("request");
              clearErrors();
            }}
          >
            Use a different email
          </Btn>
        </AuthShell>
      );
    }
    return (
      <AuthShell {...signInShell}>
        {methodPicker}
        <form onSubmit={requestCode} noValidate>
          {emailField}
          {terms}
          {errorLine}
          <Btn type="submit" block busy={busy}>
            {busy ? "Sending…" : "Email me a code"}
          </Btn>
        </form>
        {browse}
      </AuthShell>
    );
  }

  if (passwordMode === "forgot-password") {
    return (
      <AuthShell
        {...shell}
        title="Reset your password"
        sub="We’ll email you a link to set a new one."
      >
        <form onSubmit={requestPasswordReset} noValidate>
          {emailField}
          {errorLine}
          <Btn type="submit" block busy={busy}>
            {busy ? "Sending…" : "Send reset link"}
          </Btn>
        </form>
        <Btn variant="quiet" block onClick={() => switchPasswordMode("sign-in")}>
          Back to sign in
        </Btn>
      </AuthShell>
    );
  }

  if (passwordMode === "reset-link-sent" || passwordMode === "check-email") {
    const reset = passwordMode === "reset-link-sent";
    return (
      <AuthShell
        {...shell}
        fan="above"
        title="Check your email"
        sub={
          <>
            We sent a {reset ? "password reset" : "confirmation"} link to <strong>{email}</strong>.
          </>
        }
      >
        {wantedLine}
        <p className="cx-sub ac-center">
          {!reset
            ? "Tap it to confirm your account, then sign in with your password."
            : native
              ? "Open the link to set a new password in your browser, then come back and sign in here. It works for 1 hour."
              : "Tap it to set a new password. It works for 1 hour."}
        </p>
        <Btn variant="outline" onClick={() => switchPasswordMode("sign-in")}>
          Back to sign in
        </Btn>
      </AuthShell>
    );
  }

  const creating = passwordMode === "sign-up";

  return (
    <AuthShell
      {...(creating
        ? { ...shell, title: "Create your account", sub: "Free to start. No card needed." }
        : signInShell)}
    >
      {creating ? wantedLine : methodPicker}
      <form onSubmit={submitPassword} noValidate>
        {emailField}

        {creating ? (
          <PasswordFields
            label="Password"
            password={password}
            confirm={confirmPassword}
            onPassword={setPassword}
            onConfirm={setConfirmPassword}
          />
        ) : (
          <Field
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="current-password"
          />
        )}

        {creating && terms}
        {errorLine}

        <Btn type="submit" block busy={busy}>
          {busy
            ? creating ? "Creating account…" : "Signing in…"
            : creating ? "Create account" : "Sign in"}
        </Btn>
      </form>

      {showPasswordHelp && !creating && (
        <div className="cx-note">
          <p className="cx-note-body">
            Signed up with an email code or link? You may not have a password yet. Set one with{" "}
            <strong>Forgot your password?</strong> Or we can email you a code instead.
          </p>
          <div className="cx-note-actions">
            <Btn size="sm" variant="outline" onClick={() => switchAuthMethod("code")}>
              Email me a code
            </Btn>
          </div>
        </div>
      )}

      {creating ? (
        <Btn variant="quiet" block onClick={() => switchPasswordMode("sign-in")}>
          I already have an account
        </Btn>
      ) : (
        <>
          <Btn variant="quiet" block onClick={() => switchPasswordMode("forgot-password")}>
            Forgot your password?
          </Btn>
          <Btn variant="quiet" block onClick={() => switchPasswordMode("sign-up")}>
            Create an account
          </Btn>
          {browse}
        </>
      )}
    </AuthShell>
  );
}
