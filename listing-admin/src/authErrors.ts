/**
 * Shared GoTrue error copy for the auth surfaces (AuthPage, ResetPasswordPage,
 * AccountPasswordSection). Lived module-private in AuthPage.tsx until
 * 2026-07-27, which is why /reset-password used to show raw GoTrue strings.
 *
 * Match on `error.code` first — AuthApiError carries a stable code, whereas
 * the message is prose that changes between GoTrue releases. The substring
 * table stays as the fallback for errors that arrive without one.
 */

const SEND_FAILED = "We couldn’t send the email. Please try again in a few minutes.";
const NO_CONNECTION = "We couldn’t connect. Check your connection and try again.";
export const UNKNOWN_AUTH_ERROR = "Something went wrong. Please try again.";

/** Keyed by AuthApiError.code (stable across GoTrue releases). */
export const ERROR_CODE_MAP: Record<string, string> = {
  invalid_credentials: "Incorrect email or password.",
  user_already_exists: "An account with this email already exists. Try signing in instead.",
  email_address_invalid: "Please enter a valid email address.",
  over_request_rate_limit:
    "You asked for an email recently. Please wait a minute and try again.",
  over_email_send_rate_limit: "Too many emails sent. Please wait a few minutes and try again.",
  otp_expired: "This link is invalid or has expired.",
  reauthentication_needed:
    "To check it’s you, we’ve emailed you a 6-digit code.",
  reauthentication_not_valid: "That code is wrong or has expired. Ask for a new one.",
  weak_password: "Password must be at least 8 characters.",
  same_password: "That’s already your password. Choose a different one.",
  session_not_found: "Your session has expired. Please start again.",
  email_exists: "That email is already used by another account.",
  email_not_confirmed: "Please confirm your email first. Check your inbox for the link.",
  email_address_not_authorized: SEND_FAILED,
  signup_disabled: "Sign-ups are not available right now. Please contact support.",
};

/** Fallback: substring match against the raw GoTrue message. */
export const ERROR_MAP: Record<string, string> = {
  "Error sending": SEND_FAILED,
  "Email not confirmed": "Please confirm your email first. Check your inbox for the link.",
  "Failed to fetch": NO_CONNECTION,
  "Load failed": NO_CONNECTION,
  "For security purposes, you can only request this after":
    "You asked for an email recently. Please wait a minute and try again.",
  "Unable to validate email address: invalid format":
    "Please enter a valid email address.",
  "Signups not allowed for otp":
    "Sign-ups are not available right now. Please contact support.",
  "Invalid login credentials":
    "Incorrect email or password.",
  "User already registered":
    "An account with this email already exists. Try signing in instead.",
  "invalid or has expired":
    "This link is invalid or has expired.",
  "Password should be at least":
    "Password must be at least 8 characters.",
  "New password should be different":
    "That’s already your password. Choose a different one.",
  "Nonce has expired":
    "That code is wrong or has expired. Ask for a new one.",
  "Auth session missing":
    "Your session has expired. Please start again.",
  "email rate limit exceeded":
    "Too many emails sent. Please wait a few minutes and try again.",
};

/**
 * Map a GoTrue error to copy a person can act on. The server's own text is never
 * shown: anything unrecognised gets UNKNOWN_AUTH_ERROR.
 */
export function friendlyError(raw: string, code?: string): string {
  if (code && ERROR_CODE_MAP[code]) return ERROR_CODE_MAP[code];
  for (const [key, msg] of Object.entries(ERROR_MAP)) {
    if (raw.includes(key)) return msg;
  }
  return UNKNOWN_AUTH_ERROR;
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
