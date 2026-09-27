import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { createElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { sanitizeNextPath, signInPath, useSignInRedirect } from "./authRedirect";

const navigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigate };
});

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

describe("useSignInRedirect", () => {
  it("navigates to /auth carrying the pathname, search AND hash", () => {
    // The hash is what carries a fragment target like /settings#set-sec-plan
    // through the sign-in round-trip; it was previously dropped by this helper.
    navigate.mockClear();
    const { result } = renderHook(() => useSignInRedirect(), {
      wrapper: ({ children }) =>
        createElement(
          MemoryRouter,
          { initialEntries: ["/settings?tab=plan#set-sec-plan"] },
          children,
        ),
    });
    result.current();
    expect(navigate).toHaveBeenCalledWith(
      signInPath("/settings?tab=plan#set-sec-plan"),
    );
    // Guard against the regression: the encoded next path must include the hash.
    expect(navigate.mock.calls[0][0]).toContain(
      encodeURIComponent("#set-sec-plan"),
    );
  });
});
