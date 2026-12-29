/**
 * settingsModel.ts — pure, framework-free helpers for the /settings page.
 * Everything with a right/wrong answer lives here so it can be unit-tested
 * without React or Supabase: username shape, password strength and initials.
 */

import { MIN_PASSWORD_LENGTH } from "../authErrors";

// ── Username ──────────────────────────────────────────────────────────────
// Mirrors the DB constraint profiles_username_format (20261009000000). We
// lowercase on write, so the app validates the lowercased form.
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
const USERNAME_RE = /^[a-z0-9_]+$/;

/** Returns an error string, or null when the (lowercased) username is valid. */
export function validateUsername(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  if (v.length < USERNAME_MIN) {
    return `Username must be at least ${USERNAME_MIN} characters.`;
  }
  if (v.length > USERNAME_MAX) {
    return `Username must be ${USERNAME_MAX} characters or fewer.`;
  }
  if (!USERNAME_RE.test(v)) {
    return "Use only lowercase letters, numbers and underscores.";
  }
  return null;
}

/** Normalizes user input into the stored form. */
export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

// ── Password strength ─────────────────────────────────────────────────────
// A deliberately simple, transparent meter — length + character variety. The
// hard rule (min length + a number-or-symbol) is enforced by validateNewPassword
// in authErrors.ts; this only drives the 4-segment bar + label in the UI.
export type PasswordStrength = {
  /** 0–4: how many of the four segments are filled. */
  score: 0 | 1 | 2 | 3 | 4;
  label: "" | "Weak" | "Fair" | "Good" | "Strong";
};

export function passwordStrength(pw: string): PasswordStrength {
  if (!pw) return { score: 0, label: "" };

  let points = 0;
  if (pw.length >= MIN_PASSWORD_LENGTH) points += 1;
  if (pw.length >= 14) points += 1;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) points += 1;
  else if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) points += 0.5;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) points += 1;

  // A password that doesn't clear the hard minimum can never read above "Weak".
  const score = (
    pw.length < MIN_PASSWORD_LENGTH ? 1 : Math.max(1, Math.min(4, Math.round(points)))
  ) as PasswordStrength["score"];

  const label = (["", "Weak", "Fair", "Good", "Strong"] as const)[score];
  return { score, label };
}

// ── Notification columns on profiles ──────────────────────────────────────
// Only price alerts have a switch: nothing sends the other three yet, so their
// saved values are left alone.
export type NotifKey =
  | "notif_price_alerts"
  | "notif_weekly_digest"
  | "notif_product_news"
  | "notif_account_security";

// ── Initials for the gradient avatar placeholder ──────────────────────────
export function avatarInitials(name: string | null, email: string | null): string {
  const source = (name && name.trim()) || (email && email.trim()) || "";
  if (!source) return "?";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return source[0].toUpperCase();
}
