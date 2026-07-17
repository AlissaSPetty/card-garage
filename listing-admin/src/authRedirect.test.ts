import { describe, expect, it } from "vitest";
import { sanitizeNextPath, signInPath } from "./authRedirect";

describe("sanitizeNextPath", () => {
  it("falls back to / for null/undefined/empty", () => {
    expect(sanitizeNextPath(null)).toBe("/");
    expect(sanitizeNextPath(undefined)).toBe("/");
    expect(sanitizeNextPath("")).toBe("/");
  });

  it("keeps in-app absolute paths, including query strings", () => {
    expect(sanitizeNextPath("/collection")).toBe("/collection");
    expect(sanitizeNextPath("/set?series=SV&set=Foo%2FBar")).toBe(
      "/set?series=SV&set=Foo%2FBar",
    );
  });

  it("rejects off-origin and protocol-relative values (open-redirect guard)", () => {
    expect(sanitizeNextPath("//evil.com")).toBe("/");
    expect(sanitizeNextPath("https://evil.com")).toBe("/");
    expect(sanitizeNextPath("javascript:alert(1)")).toBe("/");
    expect(sanitizeNextPath("collection")).toBe("/");
  });
});

describe("signInPath", () => {
  it("returns bare /auth for the root path", () => {
    expect(signInPath("/")).toBe("/auth");
  });

  it("encodes the next path", () => {
    expect(signInPath("/collection")).toBe("/auth?next=%2Fcollection");
    expect(signInPath("/set?series=SV&set=X")).toBe(
      "/auth?next=%2Fset%3Fseries%3DSV%26set%3DX",
    );
  });

  it("sanitizes hostile input before encoding", () => {
    expect(signInPath("//evil.com")).toBe("/auth");
    expect(signInPath("https://evil.com")).toBe("/auth");
  });
});
