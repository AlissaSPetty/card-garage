import { useState, type ReactNode } from "react";
import { MIN_PASSWORD_LENGTH } from "../authErrors";
import { Field } from "../ui";
import { passwordStrength } from "./settingsModel";

/** "New password" + "Type it again", with the strength and match lines. */
export default function PasswordFields({
  password,
  confirm,
  onPassword,
  onConfirm,
  label = "New password",
  revealable = false,
  autoFocus = false,
}: {
  password: string;
  confirm: string;
  onPassword: (v: string) => void;
  onConfirm: (v: string) => void;
  label?: string;
  /** Adds a Show button. */
  revealable?: boolean;
  autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  const strength = passwordStrength(password);
  const matches = confirm === password;
  const type = show ? "text" : "password";

  let note: ReactNode = `At least ${MIN_PASSWORD_LENGTH} characters. A number or symbol makes it stronger.`;
  if (password.length >= MIN_PASSWORD_LENGTH) note = null;

  return (
    <>
      <Field
        label={label}
        type={type}
        value={password}
        onChange={(e) => onPassword(e.target.value)}
        autoComplete="new-password"
        required
        autoFocus={autoFocus}
        data-autofocus={autoFocus || undefined}
        suffix={
          revealable ? (
            <button
              type="button"
              className="cx-link ac-show"
              aria-pressed={show}
              aria-label={show ? "Hide password" : "Show password"}
              onClick={() => setShow((s) => !s)}
            >
              {show ? "Hide" : "Show"}
            </button>
          ) : undefined
        }
      />
      {password.length > 0 && (
        <p className={`ac-verdict${strength.score >= 3 ? " is-good" : ""}`}>
          <span>{strength.label}</span> password
        </p>
      )}
      {note && <p className="cx-hint">{note}</p>}
      <Field
        label="Type it again"
        type={type}
        value={confirm}
        onChange={(e) => onConfirm(e.target.value)}
        autoComplete="new-password"
        required
      />
      {confirm.length > 0 && (
        <p className={`ac-verdict${matches ? " is-good" : ""}`} aria-live="polite">
          {matches ? "Passwords match" : "Passwords don’t match yet"}
        </p>
      )}
    </>
  );
}
