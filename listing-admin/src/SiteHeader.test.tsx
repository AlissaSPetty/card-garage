/**
 * SiteHeader live-search / navigation tests.
 *
 * Focus is the header's live-search effect, which routes to /search as the user
 * types. That effect also re-runs on every route change (location is in its
 * deps), so the load-bearing guarantee under test is the regression fixed in
 * this file: navigating away (e.g. clicking a card) while a term is still in the
 * box must NOT re-fire the debounce and bounce the user back to /search.
 *
 * Only the data hooks (tier / profile / badges / dismiss) are stubbed; tierConfig,
 * collectionScope and authRedirect stay real (pure). React Router is real so
 * navigation actually happens.
 */
import { render, screen, act, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route, Link, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SiteHeader from "./SiteHeader";
import type { NameSuggestionRow } from "./nameSuggestions";

vi.mock("./useSubscriptionTier", () => ({
  useSubscriptionTier: () => ({ tier: "free", isTierReady: true }),
}));
vi.mock("./useIsOperator", () => ({
  useIsOperator: () => ({ isOperator: false, isOperatorReady: true }),
}));
vi.mock("./settings/useAccountSettings", () => ({
  useProfile: () => ({ data: null }),
}));
vi.mock("./useHeaderBadges", () => ({
  useDealsBadgeCount: () => 0,
  useAlertsBadgeCount: () => 0,
}));
// The shared UI primitives wire document/portal machinery we don't exercise
// here (the binder popover is never opened in these tests) — stub the three
// pieces SiteHeader imports so no QueryClient/portal plumbing is needed.
vi.mock("./ui", () => ({
  useDismiss: () => {},
  useAnchoredPopover: () => ({
    pos: null,
    ref: { current: null },
    open: () => {},
    close: () => {},
    isOpen: false,
  }),
  AnchoredPopover: () => null,
}));
// The persistent binder control resolves the active collection via a useQuery;
// stub it so these tests need no QueryClientProvider.
vi.mock("./activeCollection", () => ({
  useActiveCollection: () => ({
    collectionId: null,
    binderId: null,
    collection: null,
    isPersonal: true,
    isResolving: false,
  }),
}));

// Name-suggestion dropdown: stubbed so the pre-existing live-search/structure
// tests above need no QueryClientProvider (the real hook is a useQuery) and
// so the dedicated "name suggestions" describe block below can set an exact
// row list without a network/debounce round trip. Defaults to no rows, i.e.
// no dropdown — matching every test that isn't about the dropdown itself.
let suggestionRows: NameSuggestionRow[] = [];
vi.mock("./nameSuggestions", async (orig) => {
  const actual = await orig<typeof import("./nameSuggestions")>();
  return {
    ...actual,
    useNameSuggestions: (term: string) => ({
      data: actual.nameSuggestionsEligible(term) ? suggestionRows : undefined,
    }),
  };
});

// App Store 3.1.1: purchase UI is hidden inside the iOS app. Default to the web
// (purchases allowed) so every other test sees the shipped web header.
const native = vi.hoisted(() => ({ purchasesAllowed: true }));
vi.mock("./nativePlatform", () => ({
  purchasesAllowed: () => native.purchasesAllowed,
}));

const SEARCH_DEBOUNCE_MS = 300;

// A tiny app: the persistent header over a couple of routes, plus a live
// readout of the current path so assertions can watch where navigation lands.
function Harness({
  initialPath = "/",
  theme = "dark",
  setTheme = () => {},
}: {
  initialPath?: string;
  theme?: "light" | "dark";
  setTheme?: (t: "light" | "dark") => void;
}) {
  return (
    <MemoryRouter initialEntries={[initialPath]}>
      <SiteHeader
        session={null}
        theme={theme}
        setTheme={setTheme}
        onSignOut={() => {}}
      />
      <LocationReadout />
      <Routes>
        <Route
          path="/"
          element={<Link to="/card/abc/charizard">to-card</Link>}
        />
        <Route path="/search" element={<Link to="/card/abc/charizard">to-card</Link>} />
        <Route path="/card/:id/:slug" element={<div>card-detail</div>} />
        <Route path="/deals" element={<div>deals-page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

function searchBox() {
  return screen.getAllByLabelText("Search cards")[0] as HTMLInputElement;
}

function LocationReadout() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

// The header reads performance navigation timing once at mount to tell a reload
// from a fresh open. Stub it deterministically; individual tests override.
function mockNavigationType(type: "reload" | "navigate" | "back_forward") {
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([
    { type } as unknown as PerformanceEntry,
  ]);
}

beforeEach(() => {
  vi.useFakeTimers();
  mockNavigationType("navigate"); // default: treat as a fresh (non-reload) load
  suggestionRows = [];
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function loc() {
  return screen.getByTestId("loc").textContent;
}

describe("SiteHeader live search", () => {
  it("routes to /search after the debounce as the user types", () => {
    render(<Harness />);

    const input = screen.getAllByLabelText("Search cards")[0];
    fireEvent.change(input, { target: { value: "charizard" } });
    expect(loc()).toBe("/"); // not yet — debounce still pending

    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(loc()).toBe("/search?q=charizard");
  });

  it("does NOT bounce back to /search when a card is opened with a term present", () => {
    render(<Harness />);

    // Reach /search via typing (a hard load would clear it), so the box holds a
    // live term when the card is clicked.
    fireEvent.change(searchBox(), { target: { value: "charizard" } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(loc()).toBe("/search?q=charizard");
    expect(searchBox().value).toBe("charizard");

    // Click a card — the regression was the header re-routing here.
    fireEvent.click(screen.getByText("to-card"));
    expect(loc()).toBe("/card/abc/charizard");

    // Let any pending debounce fire; the header must stay put on the card page.
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 3));
    expect(loc()).toBe("/card/abc/charizard");
    expect(screen.getByText("card-detail")).toBeTruthy();
  });

  it("clears the search on a genuine reload of /search?q=", () => {
    mockNavigationType("reload");
    render(<Harness initialPath="/search?q=charizard" />);
    // A refresh starts fresh at the catalog, box empty.
    expect(loc()).toBe("/");
    expect(searchBox().value).toBe("");
  });

  it("keeps the search on a fresh open of /search?q= (shareable link)", () => {
    mockNavigationType("navigate"); // pasted link / bookmark / new tab
    render(<Harness initialPath="/search?q=charizard" />);
    // The shared URL is honored: stay on the results page, box mirrors ?q=.
    expect(loc()).toBe("/search?q=charizard");
    expect(searchBox().value).toBe("charizard");
  });

  it("clears the box when the Card Garage logo is clicked", () => {
    render(<Harness initialPath="/search?q=charizard" />);
    // Come back to a real /search session via typing so the box holds a term.
    fireEvent.change(searchBox(), { target: { value: "pikachu" } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(loc()).toBe("/search?q=pikachu");
    expect(searchBox().value).toBe("pikachu");

    fireEvent.click(screen.getAllByText("Card Garage")[0]);
    expect(loc()).toBe("/");
    expect(searchBox().value).toBe("");
  });

  it("clears the box when navigating away from the catalog", () => {
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "charizard" } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(loc()).toBe("/search?q=charizard");

    // Deals is a non-catalog route → the stale term must not linger in chrome.
    fireEvent.click(screen.getAllByText("Deals")[0]);
    expect(loc()).toBe("/deals");
    expect(searchBox().value).toBe("");
  });

  it("focuses the search field on Cmd/Ctrl+K (D12)", () => {
    render(<Harness />);
    const input = searchBox();
    expect(document.activeElement).not.toBe(input);
    act(() => {
      fireEvent.keyDown(window, { key: "k", metaKey: true });
    });
    expect(document.activeElement).toBe(input);
  });
});

describe("SiteHeader structure (Phase 2 shell)", () => {
  it("renders the Cards/Sealed domain switch (D1)", () => {
    render(<Harness />);
    expect(screen.getAllByRole("button", { name: "Cards" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Sealed" }).length).toBeGreaterThan(0);
  });

  it("adds Home and Sets nav items", () => {
    render(<Harness />);
    expect(screen.getAllByRole("link", { name: "Home" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Sets" }).length).toBeGreaterThan(0);
  });

  it("renders the persistent binder control", () => {
    render(<Harness />);
    // Signed out → a sign-in link labelled for the collection.
    expect(screen.getAllByLabelText(/My Collection/).length).toBeGreaterThan(0);
  });

  it("no longer renders the mobile bottom tab bar (D3)", () => {
    const { container } = render(<Harness />);
    expect(container.querySelector(".cg-sh-tabbar")).toBeNull();
  });
});

// A logged-out visitor has no account menu / drawer to carry the theme toggle,
// so the standalone .cg-sh-themebtn is the ONLY way for public browsing to
// switch themes (added in PR #70's 7ddacab). Assert it renders and works for a
// null session, distinct from the signed-in toggle that lives in the menu.
describe("SiteHeader logged-out theme toggle", () => {
  it("renders the standalone toggle for a logged-out session", () => {
    // theme="dark" → the toggle offers to switch to light.
    render(<Harness theme="dark" />);
    expect(
      screen.getAllByRole("button", { name: "Switch to light mode" }).length,
    ).toBeGreaterThan(0);
  });

  it("flips the theme when clicked while logged out", () => {
    const setTheme = vi.fn();
    render(<Harness theme="dark" setTheme={setTheme} />);
    fireEvent.click(
      screen.getAllByRole("button", { name: "Switch to light mode" })[0],
    );
    expect(setTheme).toHaveBeenCalledWith("light");
  });

  it("reflects the current theme in the toggle's accessible name", () => {
    // theme="light" → the toggle offers to switch to dark.
    render(<Harness theme="light" />);
    expect(
      screen.getAllByRole("button", { name: "Switch to dark mode" }).length,
    ).toBeGreaterThan(0);
  });
});

/**
 * Name-suggestion dropdown (SearchCombobox). Only the desktop field's listbox
 * is asserted against — both fields render one (same shared searchTerm), and
 * scoping with `within` keeps the duplicate mobile listbox out of the
 * `getByRole` queries below.
 */
describe("SiteHeader name-suggestion dropdown", () => {
  const prefixRow = (name: string, count: number): NameSuggestionRow => ({
    display_name: name,
    card_count: count,
    match_kind: "prefix",
  });
  const fuzzyRow = (name: string, count: number): NameSuggestionRow => ({
    display_name: name,
    card_count: count,
    match_kind: "fuzzy",
  });

  function desktopListbox() {
    return screen.getAllByRole("listbox")[0];
  }

  it("shows nothing below 3 trimmed characters even when rows are available", () => {
    suggestionRows = [prefixRow("Pikachu", 5)];
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "pi" } });
    expect(screen.queryAllByRole("listbox")).toHaveLength(0);
  });

  it("renders each row as 'Name (N)' once the term reaches 3 characters", () => {
    suggestionRows = [prefixRow("Pikachu ex", 19)];
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "pika" } });
    expect(within(desktopListbox()).getByRole("option", { name: "Pikachu ex (19)" })).toBeTruthy();
  });

  it("labels fuzzy rows under a 'Did you mean' header, never unlabeled", () => {
    suggestionRows = [fuzzyRow("Charizard", 61)];
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "charizrd" } });
    expect(within(desktopListbox()).getByText("Did you mean")).toBeTruthy();
    expect(within(desktopListbox()).getByRole("option", { name: "Charizard (61)" })).toBeTruthy();
  });

  it("does not show the 'Did you mean' header for an ordinary prefix match", () => {
    suggestionRows = [prefixRow("Pikachu ex", 19)];
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "pika" } });
    expect(within(desktopListbox()).queryByText("Did you mean")).toBeNull();
  });

  it("arrow-down then Enter picks the highlighted row and navigates to an exact-name search", () => {
    suggestionRows = [prefixRow("Pikachu ex", 19), prefixRow("Pikachu", 42)];
    render(<Harness />);
    const input = searchBox();
    // A real pick always starts from a focused field (that's how the user got
    // to type into it) — focus it first, same as a real browser would have
    // it already, so landing on /search's own "focus the field" effect below
    // sees the field already focused (focus() on an already-focused element
    // is a documented no-op) rather than firing a fresh focus event that
    // would reopen the just-closed dropdown.
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "pika" } });

    act(() => {
      fireEvent.keyDown(input, { key: "ArrowDown" });
    });
    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    expect(loc()).toBe("/search?q=Pikachu+ex&exact=1");
    expect(input.value).toBe("Pikachu ex");
    // Picking closes the dropdown.
    expect(screen.queryAllByRole("listbox")).toHaveLength(0);
  });

  it("clicking a row picks it the same way arrow+Enter does", () => {
    suggestionRows = [prefixRow("Mewtwo", 7)];
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "mew" } });

    fireEvent.click(within(desktopListbox()).getByRole("option", { name: "Mewtwo (7)" }));

    expect(loc()).toBe("/search?q=Mewtwo&exact=1");
  });

  it("Enter with nothing highlighted does not pick a suggestion", () => {
    suggestionRows = [prefixRow("Mewtwo", 7)];
    render(<Harness />);
    const input = searchBox();
    fireEvent.change(input, { target: { value: "mew" } });

    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    // No pick happened — still on the catalog, not an exact-name /search.
    expect(loc()).toBe("/");
  });

  it("Escape closes the dropdown", () => {
    suggestionRows = [prefixRow("Mewtwo", 7)];
    render(<Harness />);
    const input = searchBox();
    fireEvent.change(input, { target: { value: "mew" } });
    // Only the field the user interacted with (desktop, here) opens its own
    // dropdown — the mobile field shares the typed value but never focused.
    expect(screen.queryAllByRole("listbox")).toHaveLength(1);

    act(() => {
      fireEvent.keyDown(input, { key: "Escape" });
    });
    expect(screen.queryAllByRole("listbox")).toHaveLength(0);
  });

  it("drops ?exact=1 the moment the user types a real keystroke afterward", () => {
    suggestionRows = [prefixRow("Pikachu", 5)];
    render(<Harness />);
    const input = searchBox();
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "pika" } });
    act(() => fireEvent.keyDown(input, { key: "ArrowDown" }));
    act(() => fireEvent.keyDown(input, { key: "Enter" }));
    expect(loc()).toBe("/search?q=Pikachu&exact=1");

    // A genuine keystroke after the pick — the live-search debounce effect
    // must route WITHOUT re-navigating to the exact URL first (no bounce) and
    // must strip `exact` out of the carried-over params.
    fireEvent.change(searchBox(), { target: { value: "Pikachu x" } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(loc()).toBe("/search?q=Pikachu+x");
  });
});

// A signed-in FREE user sees upgrade CTAs on the web; inside the iOS app every
// one of them is gone and "Plan & billing" becomes a neutral "Plan" (App Store
// Guideline 3.1.1/3.1.3 — no purchase UI and no steering without IAP).
describe("SiteHeader purchase UI on native iOS", () => {
  const session = {
    access_token: "t",
    user: { id: "u1", email: "free@example.com" },
  } as unknown as import("@supabase/supabase-js").Session;

  function SignedIn() {
    return (
      <MemoryRouter initialEntries={["/"]}>
        <SiteHeader session={session} theme="dark" setTheme={() => {}} onSignOut={() => {}} />
      </MemoryRouter>
    );
  }

  afterEach(() => {
    native.purchasesAllowed = true;
  });

  it("shows the upgrade CTA to a free user on the web", () => {
    render(<SignedIn />);
    expect(screen.getAllByText(/UPGRADE TO PRO/).length).toBeGreaterThan(0);
  });

  it("renders no upgrade CTA or billing link inside the iOS app", () => {
    native.purchasesAllowed = false;
    const { container } = render(<SignedIn />);
    expect(screen.queryByText(/UPGRADE/i)).toBeNull();
    expect(container.querySelector(".cg-sh-upgradebtn")).toBeNull();
    // Open the account menu: still no upgrade row, and the plan item is neutral.
    fireEvent.click(container.querySelector(".cg-sh-avatarbtn") as HTMLElement);
    expect(container.querySelector(".cg-sh-accountpop")).not.toBeNull();
    expect(container.querySelector(".cg-sh-upgraderow")).toBeNull();
    expect(screen.getByText("Plan")).toBeInTheDocument();
    expect(screen.queryByText(/Plan & billing/)).toBeNull();
    expect(screen.queryByText(/Seller Pro/)).toBeNull();
  });
});
