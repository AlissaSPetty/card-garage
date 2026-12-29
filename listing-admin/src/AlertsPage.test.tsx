import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import AlertsPage from "./AlertsPage";

const state = vi.hoisted(() => ({
  tier: "free",
  alerts: [] as unknown[],
  purchases: true,
  wishlist: [] as unknown[],
}));

vi.mock("./useAlerts", () => ({ useDeleteAlert: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock("./useSubscriptionTier", () => ({
  useSubscriptionTier: () => ({ tier: state.tier, tierReady: true }),
}));
vi.mock("./useIsOperator", () => ({ useIsOperator: () => ({ isOperator: false }) }));
vi.mock("./settings/useAccountSettings", () => ({ useProfile: () => ({ data: undefined }) }));
vi.mock("./collection/useQuickAddSearch", () => ({
  QUICK_ADD_MIN_CHARS: 2,
  useQuickAddSearch: () => ({ candidates: [], isSearching: false }),
}));
vi.mock("./alerts/useAlertsData", () => ({
  gradedKey: () => "",
  useAlertsData: () => ({
    singles: [],
    sealed: [],
    alerts: state.alerts,
    gradedCents: new Map(),
    isLoading: false,
    error: null,
    retry: vi.fn(),
  }),
}));
vi.mock("./alerts/useWishlistData", () => ({
  useWishlistData: () => ({ singles: state.wishlist, sealed: [] }),
}));
vi.mock("./nativePlatform", async (orig) => ({
  ...(await orig<typeof import("./nativePlatform")>()),
  purchasesAllowed: () => state.purchases,
}));
vi.mock("./alerts/useTrialAvailable", () => ({ useTrialAvailable: () => false }));
vi.mock("./alerts/AlertSheet", () => ({ AlertSheet: () => null }));

function Loc() {
  const l = useLocation();
  return <div data-testid="loc">{l.pathname}</div>;
}
function open(path: string) {
  const session = { user: { id: "u1", email: "a@example.test" } } as never;
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/alerts"
          element={<AlertsPage session={session} theme="dark" setTheme={() => {}} onSignOut={() => {}} />}
        />
        <Route path="*" element={null} />
      </Routes>
      <Loc />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  state.tier = "free";
  state.alerts = [];
  state.purchases = true;
  state.wishlist = [];
});

describe("AlertsPage", () => {
  it.each([
    ["wishlist", "/collection/wishlist"],
    ["deals", "/deals"],
  ])("sends the old %s tab to its own page", (tab, to) => {
    open(`/alerts?tab=${tab}`);
    expect(screen.getByTestId("loc").textContent).toBe(to);
  });

  it("offers a free account no way to create an alert", () => {
    open("/alerts");
    expect(screen.getByText("Never miss a price")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New alert" })).toBeNull();
  });

  it("shows a paid account how many are used, and stops at the cap", () => {
    state.tier = "seller_pro";
    state.alerts = Array.from({ length: 25 }, (_, i) => ({ id: `a${i}` }));
    open("/alerts");
    expect(screen.getByText("25 of 25 used")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New alert" })).toBeDisabled();
  });

  const wished = { cardId: "c1", name: "Raikou ex", imageUrl: null, currentPriceCents: 9179, isSealed: false };

  it("shows a free account its wishlist under the lock", () => {
    state.wishlist = [wished];
    open("/alerts");
    expect(screen.getByRole("heading", { name: "From your wishlist" })).toBeInTheDocument();
    expect(screen.getByText("You could be watching these")).toBeInTheDocument();
  });

  it("in the iPhone app keeps the wishlist and shows no price, trial or upgrade", () => {
    state.purchases = false;
    state.wishlist = [wished];
    open("/alerts");
    expect(screen.getByRole("heading", { name: "From your wishlist" })).toBeInTheDocument();
    expect(screen.getByText("Still saved, with today\u2019s prices")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$12|free for|a month|upgrade|trial/i);
    expect(screen.queryByRole("link", { name: /try|upgrade|plan/i })).toBeNull();
  });
});
