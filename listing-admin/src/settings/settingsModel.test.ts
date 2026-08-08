import { describe, expect, it } from "vitest";
import {
  validateUsername,
  normalizeUsername,
  passwordStrength,
  notifSummary,
  avatarInitials,
  NOTIF_ROWS,
  type NotifKey,
} from "./settingsModel";

describe("validateUsername", () => {
  it("accepts a valid handle", () => {
    expect(validateUsername("samo")).toBeNull();
    expect(validateUsername("sam_o_99")).toBeNull();
  });
  it("lowercases before validating so mixed case is fine", () => {
    expect(validateUsername("SamO")).toBeNull();
  });
  it("rejects too short / too long", () => {
    expect(validateUsername("ab")).toMatch(/at least/);
    expect(validateUsername("a".repeat(31))).toMatch(/or fewer/);
  });
  it("rejects illegal characters", () => {
    expect(validateUsername("sam o")).toMatch(/lowercase/);
    expect(validateUsername("sam@o")).toMatch(/lowercase/);
    expect(validateUsername("sam-o")).toMatch(/lowercase/);
  });
});

describe("normalizeUsername", () => {
  it("trims and lowercases", () => {
    expect(normalizeUsername("  SamO  ")).toBe("samo");
  });
});

describe("passwordStrength", () => {
  it("is empty for empty input", () => {
    expect(passwordStrength("")).toEqual({ score: 0, label: "" });
  });
  it("never rates a below-minimum password above Weak", () => {
    const s = passwordStrength("aB3$");
    expect(s.score).toBe(1);
    expect(s.label).toBe("Weak");
  });
  it("rates a long mixed password Strong", () => {
    const s = passwordStrength("g4rd0!Charizard");
    expect(s.score).toBe(4);
    expect(s.label).toBe("Strong");
  });
  it("score maps to a non-empty label once non-empty", () => {
    const s = passwordStrength("password1");
    expect(s.score).toBeGreaterThanOrEqual(1);
    expect(s.label).not.toBe("");
  });
});

describe("notifSummary", () => {
  const all = (v: boolean): Record<NotifKey, boolean> =>
    Object.fromEntries(NOTIF_ROWS.map((r) => [r.key, v])) as Record<NotifKey, boolean>;
  it("counts enabled rows", () => {
    expect(notifSummary(all(true))).toBe("4 of 4 emails on");
    const three = { ...all(true), notif_product_news: false };
    expect(notifSummary(three)).toBe("3 of 4 emails on");
  });
});

describe("avatarInitials", () => {
  it("uses two-word initials from a name", () => {
    expect(avatarInitials("Sam Ortega", "x@y.com")).toBe("SO");
  });
  it("falls back to the first letter of a single name", () => {
    expect(avatarInitials("Cher", null)).toBe("C");
  });
  it("falls back to email when no name", () => {
    expect(avatarInitials(null, "sam@email.com")).toBe("S");
  });
  it("returns ? when nothing is known", () => {
    expect(avatarInitials(null, null)).toBe("?");
  });
});
