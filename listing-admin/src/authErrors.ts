/**
 * Shared GoTrue error copy for the auth surfaces (AuthPage, ResetPasswordPage,
 * AccountPasswordSection). Lived module-private in AuthPage.tsx until
 * 2026-07-27, which is why /reset-password used to show raw GoTrue strings.
 *
 * Match on `error.code` first — AuthApiError carries a stable code, whereas
 * the message is prose that changes between GoTrue releases. The substring
 * table stays as the fallback for errors that arrive without one.
 */

/** Keyed by AuthApiError.code (stable across GoTrue releases). */
export const ERROR_CODE_MAP: Record<string, string> = {
  invalid_credentials: "Incorrect email or password.",
  user_already_exists: "An account with this email already exists — try signing in instead.",
  email_address_invalid: "Please enter a valid email address.",
  over_request_rate_limit:
    "You requested a link recently — please wait a minute before trying again.",
  over_email_send_rate_limit: "Too many emails sent — please wait a few minutes and try again.",
  otp_expired: "This link is invalid or has expired.",
  reauthentication_needed:
    "For security, confirm it's you — we've emailed you a 6-digit code.",
  reauthentication_not_valid: "That code is wrong or has expired — request a new one.",
  weak_password: "Password must be at least 8 characters.",
  same_password: "That's already your password — choose a different one.",
  session_not_found: "Your session has expired. Please start again.",
};

/** Fallback: substring match against the raw GoTrue message. */
export const ERROR_MAP: Record<string, string> = {
  "For security purposes, you can only request this after":
    "You requested a link recently — please wait a minute before trying again.",
  "Unable to validate email address: invalid format":
    "Please enter a valid email address.",
  "Signups not allowed for otp":
    "Sign-ups are not available right now. Please contact support.",
  "Invalid login credentials":
    "Incorrect email or password.",
  "User already registered":
    "An account with this email already exists — try signing in instead.",
  "invalid or has expired":
    "This link is invalid or has expired.",
  "Password should be at least":
    "Password must be at least 8 characters.",
  "New password should be different":
    "That's already your password — choose a different one.",
  "Nonce has expired":
    "That code is wrong or has expired — request a new one.",
  "Auth session missing":
    "Your session has expired. Please start again.",
  "email rate limit exceeded":
    "Too many emails sent — please wait a few minutes and try again.",
};

/**
 * Map a GoTrue error to copy a person can act on. Unknown errors fall through
 * verbatim rather than being swallowed into a generic message.
 */
export function friendlyError(raw: string, code?: string): string {
  if (code && ERROR_CODE_MAP[code]) return ERROR_CODE_MAP[code];
  for (const [key, msg] of Object.entries(ERROR_MAP)) {
    if (raw.includes(key)) return msg;
  }
  return raw;
}

/** Shared minimum, matching `minimum_password_length` in supabase/config.toml. */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * Client-side password validation shared by every set-a-password form.
 * Returns null when the pair is acceptable.
 */
export function validateNewPassword(password: string, confirmPassword: string): string | null {
  if (!password) return "Please enter a new password.";
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password !== confirmPassword) return "Passwords do not match.";
  return null;
}
