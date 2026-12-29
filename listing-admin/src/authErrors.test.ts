import { describe, expect, it } from "vitest";
import {
  ERROR_CODE_MAP,
  ERROR_MAP,
  MIN_PASSWORD_LENGTH,
  UNKNOWN_AUTH_ERROR,
  friendlyError,
  validateNewPassword,
} from "./authErrors";

describe("friendlyError", () => {
  it("maps every code in ERROR_CODE_MAP", () => {
    for (const [code, msg] of Object.entries(ERROR_CODE_MAP)) {
      expect(friendlyError("some raw gotrue prose", code)).toBe(msg);
    }
  });

  it("maps every substring in ERROR_MAP", () => {
    for (const [key, msg] of Object.entries(ERROR_MAP)) {
      expect(friendlyError(`AuthApiError: ${key} — trailing detail`)).toBe(msg);
    }
  });

  it("prefers the code over a conflicting substring match", () => {
    // Raw prose says "invalid credentials", the code says the password is weak.
    expect(friendlyError("Invalid login credentials", "weak_password")).toBe(
      ERROR_CODE_MAP.weak_password,
    );
  });

  it("falls back to substring matching for an unrecognised code", () => {
    expect(friendlyError("Invalid login credentials", "unheard_of_code")).toBe(
      "Incorrect email or password.",
    );
  });

  it("never shows the server's own text", () => {
    expect(friendlyError("Error sending magic link email", "unexpected_failure")).toBe(
      "We couldn’t send the email. Please try again in a few minutes.",
    );
    expect(friendlyError("Error sending recovery email")).toMatch(/couldn’t send the email/);
    expect(friendlyError("Database error saving new user", "brand_new_code")).toBe(
      UNKNOWN_AUTH_ERROR,
    );
  });

  it("maps the errors this feature surfaces", () => {
    expect(friendlyError("", "reauthentication_needed")).toMatch(/6-digit code/);
    expect(friendlyError("", "otp_expired")).toMatch(/invalid or has expired/);
    expect(friendlyError("", "weak_password")).toMatch(/at least 8 characters/);
    expect(friendlyError("", "same_password")).toMatch(/already your password/);
    expect(friendlyError("", "session_not_found")).toMatch(/session has expired/);
    expect(friendlyError("", "over_email_send_rate_limit")).toMatch(/Too many emails/);
  });
});

describe("validateNewPassword", () => {
  it("requires a password", () => {
    expect(validateNewPassword("", "")).toBe("Please enter a new password.");
  });

  it("enforces the shared minimum length", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(validateNewPassword("short7c", "short7c")).toBe(
      "Password must be at least 8 characters.",
    );
  });

  it("requires the confirmation to match", () => {
    expect(validateNewPassword("longenough1", "longenough2")).toBe("Passwords do not match.");
  });

  it("accepts a valid pair", () => {
    expect(validateNewPassword("longenough1", "longenough1")).toBeNull();
  });

  it("reports length before mismatch", () => {
    expect(validateNewPassword("short", "different")).toMatch(/at least 8/);
  });
});
