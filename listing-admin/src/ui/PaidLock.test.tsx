import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import PaidLock from "./PaidLock";

const native = vi.hoisted(() => ({ purchasesAllowed: true }));
vi.mock("../nativePlatform", () => ({
  purchasesAllowed: () => native.purchasesAllowed,
}));

afterEach(() => {
  native.purchasesAllowed = true;
});

function renderLock(props: Parameters<typeof PaidLock>[0]) {
  return render(
    <MemoryRouter>
      <PaidLock {...props} />
    </MemoryRouter>,
  );
}

describe("PaidLock upgrade CTA (App Store 3.1.1)", () => {
  it("links a signed-in free user to the plan section on the web", () => {
    renderLock({ message: "Graded prices are a paid feature.", sessionUserId: "u1", signInHref: "/auth" });
    expect(screen.getByRole("link", { name: /Upgrade/ })).toHaveAttribute(
      "href",
      "/settings#set-sec-plan",
    );
  });

  it("shows the message but no upgrade link inside the iOS app", () => {
    native.purchasesAllowed = false;
    renderLock({ message: "Graded prices are a paid feature.", sessionUserId: "u1", signInHref: "/auth" });
    expect(screen.getByText(/Graded prices are a paid feature/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("drops the panel CTA inside the iOS app", () => {
    native.purchasesAllowed = false;
    renderLock({ message: "Value history is a paid feature.", variant: "panel" });
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("keeps the Sign-in CTA for a logged-out visitor inside the iOS app", () => {
    native.purchasesAllowed = false;
    renderLock({ message: "Sign in to set alerts.", sessionUserId: null, signInHref: "/auth?next=%2F" });
    expect(screen.getByRole("link", { name: /Sign in/ })).toHaveAttribute("href", "/auth?next=%2F");
  });
});
