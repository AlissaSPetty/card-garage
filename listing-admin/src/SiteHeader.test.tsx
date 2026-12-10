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
import { render, screen, act, fireEvent, within, cleanup } from "@testing-library/react";
import { MemoryRouter, Routes, Route, Link, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SiteHeader from "./SiteHeader";
import { EMPTY_NAME_SUGGESTIONS, type GroupedNameSuggestions, type NameSuggestionRow } from "./nameSuggestions";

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
// so the dedicated "name suggestions" describe block below can set exact
// sections without a network/debounce round trip. Defaults to no rows, i.e.
// no dropdown — matching every test that isn't about the dropdown itself.
let suggestionRows: GroupedNameSuggestions = EMPTY_NAME_SUGGESTIONS;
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
  return screen.getAllByLabelText("Search cards and sealed products")[0] as HTMLInputElement;
}

function BackButton() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(-1)}>
      history-back
    </button>
  );
}

function LocationReadout() {
  const loc = useLocation();
  return (
    <>
      <div data-testid="loc">{loc.pathname + loc.search}</div>
      <div data-testid="loc-state">{JSON.stringify(loc.state ?? null)}</div>
      <BackButton />
    </>
  );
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
  suggestionRows = EMPTY_NAME_SUGGESTIONS;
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

    const input = screen.getAllByLabelText("Search cards and sealed products")[0];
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
  const groups = (
    cards: NameSuggestionRow[],
    sealed: NameSuggestionRow[] = [],
    totals: { cardsTotal?: number; sealedTotal?: number } = {},
  ): GroupedNameSuggestions => ({
    cards,
    sealed,
    cardsTotal: totals.cardsTotal ?? cards.length,
    sealedTotal: totals.sealedTotal ?? sealed.length,
  });
  const five = (prefix: string) => [1, 2, 3, 4, 5].map((i) => prefixRow(`${prefix} ${i}`, i));

  function desktopListbox() {
    return screen.getAllByRole("listbox")[0];
  }
  const SCROLL_STATE = JSON.stringify({ scrollToResults: true });

  it("shows nothing below 3 trimmed characters even when rows are available", () => {
    suggestionRows = groups([prefixRow("Pikachu", 5)]);
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "pi" } });
    expect(screen.queryAllByRole("listbox")).toHaveLength(0);
  });

  it("renders each row as 'Name (N)' once the term reaches 3 characters", () => {
    suggestionRows = groups([prefixRow("Pikachu ex", 19)]);
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "pika" } });
    expect(within(desktopListbox()).getByRole("option", { name: "Pikachu ex (19)" })).toBeTruthy();
  });

  it("renders Cards then Sealed products as labelled groups, hiding an empty section", () => {
    suggestionRows = groups([prefixRow("Charizard", 55)], [prefixRow("Charizard ex Premium Collection", 1)]);
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "char" } });
    const sections = within(desktopListbox()).getAllByRole("group");
    expect(sections).toHaveLength(2);
    // Order: Cards first, then Sealed products — each a group named by its heading.
    expect(sections[0]).toBe(within(desktopListbox()).getByRole("group", { name: "Cards" }));
    expect(sections[1]).toBe(within(desktopListbox()).getByRole("group", { name: "Sealed products" }));
    expect(within(sections[0]).getByRole("option", { name: "Charizard (55)" })).toBeTruthy();
    expect(within(sections[1]).getByRole("option", { name: "Charizard ex Premium Collection (1)" })).toBeTruthy();

    // Cards-only result: no Sealed group at all.
    cleanupAndRender(groups([prefixRow("Pikachu", 5)]), "pika");
    expect(within(desktopListbox()).getAllByRole("group")).toHaveLength(1);
    expect(within(desktopListbox()).queryByText("Sealed products")).toBeNull();

    // Sealed-only result: no Cards group.
    cleanupAndRender(groups([], [prefixRow("Surging Sparks Elite Trainer Box", 1)]), "surging");
    expect(within(desktopListbox()).getAllByRole("group")).toHaveLength(1);
    expect(within(desktopListbox()).queryByText("Cards")).toBeNull();
  });

  function cleanupAndRender(next: GroupedNameSuggestions, term: string) {
    cleanup();
    suggestionRows = next;
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: term } });
  }

  it("shows 'View more' only for a section with more than 5 matches", () => {
    suggestionRows = groups(five("Card"), five("Box"), { cardsTotal: 22, sealedTotal: 5 });
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "char" } });
    const list = desktopListbox();
    expect(within(list).getByRole("option", { name: "View more cards" })).toBeTruthy();
    expect(within(list).queryByRole("option", { name: "View more sealed products" })).toBeNull();
    // 5 + 1 view-more + 5
    expect(within(list).getAllByRole("option")).toHaveLength(11);
  });

  it("labels a fuzzy section under 'Did you mean', per section", () => {
    suggestionRows = groups([fuzzyRow("Charizard", 61)], [prefixRow("Charzard Box", 1)]);
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "charzard" } });
    const [cards, sealed] = within(desktopListbox()).getAllByRole("group");
    expect(within(cards).getByText("Did you mean")).toBeTruthy();
    expect(within(cards).getByRole("option", { name: "Charizard (61)" })).toBeTruthy();
    expect(within(sealed).queryByText("Did you mean")).toBeNull();
  });

  it("does not show the 'Did you mean' header for an ordinary prefix match", () => {
    suggestionRows = groups([prefixRow("Pikachu ex", 19)]);
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "pika" } });
    expect(within(desktopListbox()).queryByText("Did you mean")).toBeNull();
  });

  it("arrow-down then Enter picks the highlighted card and navigates to an exact Cards search, scrolled", () => {
    suggestionRows = groups([prefixRow("Pikachu ex", 19), prefixRow("Pikachu", 42)]);
    render(<Harness />);
    const input = searchBox();
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "pika" } });

    act(() => {
      fireEvent.keyDown(input, { key: "ArrowDown" });
    });
    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    expect(loc()).toBe("/search?q=Pikachu+ex&exact=1&tab=cards");
    expect(screen.getByTestId("loc-state").textContent).toBe(SCROLL_STATE);
    expect(input.value).toBe("Pikachu ex");
    // Picking closes the dropdown and landing on /search does not reopen it.
    // The desktop field is NOT blurred here — SearchPage hands focus to its
    // results region (SearchPage.test.tsx), so a keyboard user never lands
    // on <body>.
    expect(screen.queryAllByRole("listbox")).toHaveLength(0);
    expect(document.activeElement).toBe(input);
  });

  it("the mobile field picks the same way and blurs itself (drops the on-screen keyboard)", () => {
    suggestionRows = groups([prefixRow("Pikachu ex", 19)], [prefixRow("Pikachu Box", 1)]);
    render(<Harness />);
    const mobile = screen.getAllByLabelText("Search cards and sealed products")[1] as HTMLInputElement;
    act(() => mobile.focus());
    fireEvent.change(mobile, { target: { value: "pika" } });
    const list = screen.getAllByRole("listbox");
    expect(list).toHaveLength(1);
    expect(mobile.getAttribute("aria-controls")).toBe(list[0].id);
    expect(list[0].id).toBe("cg-sh-suggest-list-mobile");

    fireEvent.click(within(list[0]).getByRole("option", { name: "Pikachu Box (1)" }));

    expect(loc()).toBe("/search?q=Pikachu+Box&exact=1&tab=sealed");
    expect(screen.getByTestId("loc-state").textContent).toBe(SCROLL_STATE);
    expect(document.activeElement).not.toBe(mobile);
    expect(screen.queryAllByRole("listbox")).toHaveLength(0);
  });

  it("is labelled for cards AND sealed, and only points aria-controls at a rendered listbox", () => {
    suggestionRows = groups([prefixRow("Mewtwo", 7)]);
    render(<Harness />);
    const input = searchBox();
    expect(input.getAttribute("aria-controls")).toBeNull();
    fireEvent.change(input, { target: { value: "mew" } });
    expect(input.getAttribute("aria-controls")).toBe(desktopListbox().id);
    act(() => fireEvent.keyDown(input, { key: "Escape" }));
    expect(input.getAttribute("aria-controls")).toBeNull();
  });

  it("a phrase-matched section ('booster bundle') is unlabeled and gets 'View more' when it has more than 5", () => {
    const phrase = (name: string): NameSuggestionRow => ({ display_name: name, card_count: 1, match_kind: "phrase" });
    suggestionRows = groups(
      [],
      ["Delta Reign", "30th Celebration", "Pitch Black", "Chaos Rising", "Perfect Order"].map((set) => phrase(`${set} Booster Bundle`)),
      { sealedTotal: 42 },
    );
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "booster bundle" } });
    const list = desktopListbox();
    expect(within(list).getAllByRole("group")).toHaveLength(1);
    expect(within(list).queryByText("Did you mean")).toBeNull();
    expect(within(list).getByRole("option", { name: "Delta Reign Booster Bundle (1)" })).toBeTruthy();
    expect(within(list).getByRole("option", { name: "View more sealed products" })).toBeTruthy();
  });

  it("never shows 'View more' under a fuzzy ('Did you mean') section", () => {
    suggestionRows = groups(
      five("Charizard").map((r) => ({ ...r, match_kind: "fuzzy" as const })),
      five("Box"),
      { cardsTotal: 39, sealedTotal: 37 },
    );
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "charzard" } });
    const list = desktopListbox();
    expect(within(list).queryByRole("option", { name: "View more cards" })).toBeNull();
    // The prefix sealed section still gets one.
    expect(within(list).getByRole("option", { name: "View more sealed products" })).toBeTruthy();
  });

  it("drops a highlight that no longer points at a row when the list shrinks under the same term", () => {
    suggestionRows = groups(five("Card"));
    const { rerender } = render(<Harness />);
    const input = searchBox();
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "card" } });
    for (let i = 0; i < 5; i++) act(() => fireEvent.keyDown(input, { key: "ArrowDown" }));
    expect(input.getAttribute("aria-activedescendant")).toBe("cg-sh-suggest-opt-desktop-4");

    // Fresh data for the same held value: only two rows now.
    suggestionRows = groups([prefixRow("Card 1", 1), prefixRow("Card 2", 2)]);
    rerender(<Harness />);
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    act(() => fireEvent.keyDown(input, { key: "ArrowDown" }));
    expect(input.getAttribute("aria-activedescendant")).toBe("cg-sh-suggest-opt-desktop-0");
  });

  describe("keeping the highlighted row visible inside the listbox", () => {
    // jsdom has no layout: give the listbox a 0–100 px box and put every
    // option below it (top 150), so any option that gets scrolled to moves
    // the LISTBOX's scrollTop by 80 — and nothing else.
    let origRect: typeof HTMLElement.prototype.getBoundingClientRect;
    let pageScroll: ReturnType<typeof vi.fn>;
    let origScrollIntoView: typeof Element.prototype.scrollIntoView;
    beforeEach(() => {
      origRect = HTMLElement.prototype.getBoundingClientRect;
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        const box = this.getAttribute("role") === "listbox" ? { top: 0, bottom: 100 } : { top: 150, bottom: 180 };
        return { ...box, left: 0, right: 100, width: 100, height: box.bottom - box.top, x: 0, y: box.top, toJSON() {} } as DOMRect;
      };
      pageScroll = vi.fn();
      origScrollIntoView = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = pageScroll as unknown as Element["scrollIntoView"];
    });
    afterEach(() => {
      HTMLElement.prototype.getBoundingClientRect = origRect;
      Element.prototype.scrollIntoView = origScrollIntoView;
    });

    it("scrolls only the listbox (never the page) for a keyboard-driven highlight", () => {
      suggestionRows = groups(five("Card"), five("Box"), { cardsTotal: 9, sealedTotal: 9 });
      render(<Harness />);
      const input = searchBox();
      act(() => input.focus());
      fireEvent.change(input, { target: { value: "card" } });
      const list = desktopListbox();
      expect(list.scrollTop).toBe(0);
      act(() => fireEvent.keyDown(input, { key: "ArrowDown" }));
      expect(list.scrollTop).toBe(80);
      expect(pageScroll).not.toHaveBeenCalled();
    });

    it("an arrow key that does not move the highlight (one-row list) does not leak into a later hover", () => {
      suggestionRows = groups([prefixRow("Mewtwo", 7)]);
      const { rerender } = render(<Harness />);
      const input = searchBox();
      act(() => input.focus());
      fireEvent.change(input, { target: { value: "mewt" } });
      const list = desktopListbox();
      act(() => fireEvent.keyDown(input, { key: "ArrowDown" })); // -1 -> 0 (scrolls: keyboard)
      list.scrollTop = 0;
      act(() => fireEvent.keyDown(input, { key: "ArrowDown" })); // 0 -> 0: no change
      // The list grows under the held value; the user then HOVERS a row.
      suggestionRows = groups(five("Mewtwo"));
      rerender(<Harness />);
      const row = within(desktopListbox()).getByRole("option", { name: "Mewtwo 4 (4)" });
      fireEvent.mouseEnter(row);
      expect(input.getAttribute("aria-activedescendant")).toBe(row.id);
      expect(desktopListbox().scrollTop).toBe(0);
    });

    it("does not scroll the list for a hover-driven highlight", () => {
      suggestionRows = groups(five("Card"), five("Box"), { cardsTotal: 9, sealedTotal: 9 });
      render(<Harness />);
      const input = searchBox();
      act(() => input.focus());
      fireEvent.change(input, { target: { value: "card" } });
      const list = desktopListbox();
      const row = within(list).getByRole("option", { name: "Box 4 (4)" });
      fireEvent.mouseEnter(row);
      expect(input.getAttribute("aria-activedescendant")).toBe(row.id);
      expect(list.scrollTop).toBe(0);
      expect(pageScroll).not.toHaveBeenCalled();
    });
  });

  it("the keyboard highlight runs across both sections, including View-more rows", () => {
    suggestionRows = groups(five("Card"), [prefixRow("Some Box", 1)], { cardsTotal: 9 });
    render(<Harness />);
    const input = searchBox();
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "card" } });

    // 5 card options, then "View more cards" (6th), then the sealed row (7th).
    for (let i = 0; i < 6; i++) act(() => fireEvent.keyDown(input, { key: "ArrowDown" }));
    expect(input.getAttribute("aria-activedescendant")).toBe(
      within(desktopListbox()).getByRole("option", { name: "View more cards" }).id,
    );
    act(() => fireEvent.keyDown(input, { key: "ArrowDown" }));
    expect(input.getAttribute("aria-activedescendant")).toBe(
      within(desktopListbox()).getByRole("option", { name: "Some Box (1)" }).id,
    );
    // Wraps back to the first card.
    act(() => fireEvent.keyDown(input, { key: "ArrowDown" }));
    expect(input.getAttribute("aria-activedescendant")).toBe(
      within(desktopListbox()).getByRole("option", { name: "Card 1 (1)" }).id,
    );
    // ArrowUp from the first wraps to the last (the sealed row); Enter picks it.
    act(() => fireEvent.keyDown(input, { key: "ArrowUp" }));
    act(() => fireEvent.keyDown(input, { key: "Enter" }));
    expect(loc()).toBe("/search?q=Some+Box&exact=1&tab=sealed");
  });

  it("clicking a sealed row navigates to an exact Sealed search", () => {
    suggestionRows = groups([], [prefixRow("Surging Sparks Elite Trainer Box", 1)]);
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "surging" } });

    fireEvent.click(within(desktopListbox()).getByRole("option", { name: "Surging Sparks Elite Trainer Box (1)" }));

    expect(loc()).toBe("/search?q=Surging+Sparks+Elite+Trainer+Box&exact=1&tab=sealed");
    expect(screen.getByTestId("loc-state").textContent).toBe(SCROLL_STATE);
  });

  it("clicking a card row picks it the same way arrow+Enter does", () => {
    suggestionRows = groups([prefixRow("Mewtwo", 7)]);
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: "mew" } });

    fireEvent.click(within(desktopListbox()).getByRole("option", { name: "Mewtwo (7)" }));

    expect(loc()).toBe("/search?q=Mewtwo&exact=1&tab=cards");
  });

  it("'View more' navigates to the full (non-exact) results for the typed term on that tab, scrolled", () => {
    suggestionRows = groups(five("Card"), five("Box"), { cardsTotal: 22, sealedTotal: 37 });
    render(<Harness />);
    fireEvent.change(searchBox(), { target: { value: " charizard " } });

    fireEvent.click(within(desktopListbox()).getByRole("option", { name: "View more sealed products" }));

    expect(loc()).toBe("/search?q=charizard&tab=sealed");
    expect(screen.getByTestId("loc-state").textContent).toBe(SCROLL_STATE);
    // The box keeps what the user typed; no debounce bounce afterwards.
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 2));
    expect(loc()).toBe("/search?q=charizard&tab=sealed");
  });

  it("View more / re-pick onto the IDENTICAL URL replaces the entry (still with scroll state) instead of stacking duplicates", () => {
    suggestionRows = groups(five("Card"), [], { cardsTotal: 22 });
    render(<Harness />);
    const input = searchBox();
    fireEvent.change(input, { target: { value: "char" } });
    fireEvent.click(within(desktopListbox()).getByRole("option", { name: "View more cards" }));
    expect(loc()).toBe("/search?q=char&tab=cards");

    // Same target again.
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "char " } });
    fireEvent.change(input, { target: { value: "char" } });
    fireEvent.click(within(desktopListbox()).getByRole("option", { name: "View more cards" }));
    expect(loc()).toBe("/search?q=char&tab=cards");
    expect(screen.getByTestId("loc-state").textContent).toBe(SCROLL_STATE);

    // ONE Back leaves the results page: the second click replaced, not pushed.
    fireEvent.click(screen.getByRole("button", { name: "history-back" }));
    expect(loc()).toBe("/");
  });

  it("re-picking while already on /search navigates again with fresh scroll state", () => {
    suggestionRows = groups([prefixRow("Mewtwo", 7), prefixRow("Mewtwo ex", 3)]);
    render(<Harness initialPath="/search?q=mew&tab=sealed" />);
    fireEvent.change(searchBox(), { target: { value: "mewt" } });
    fireEvent.click(within(desktopListbox()).getByRole("option", { name: "Mewtwo ex (3)" }));
    expect(loc()).toBe("/search?q=Mewtwo+ex&exact=1&tab=cards");
    expect(screen.getByTestId("loc-state").textContent).toBe(SCROLL_STATE);
  });

  it("Back onto a pick's /search entry is an ordinary landing: the field is focused again", () => {
    suggestionRows = groups([prefixRow("Mewtwo", 7)]);
    render(<Harness />);
    const input = searchBox();
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "mew" } });
    fireEvent.click(within(desktopListbox()).getByRole("option", { name: "Mewtwo (7)" }));
    expect(loc()).toBe("/search?q=Mewtwo&exact=1&tab=cards");

    // Open a card, move focus away, then Back onto the pick's entry (state
    // still on it, navigation type POP).
    fireEvent.click(screen.getByRole("link", { name: "to-card" }));
    expect(screen.getByText("card-detail")).toBeTruthy();
    const back = screen.getByRole("button", { name: "history-back" });
    act(() => back.focus());
    fireEvent.click(back);
    expect(loc()).toBe("/search?q=Mewtwo&exact=1&tab=cards");
    expect(screen.getByTestId("loc-state").textContent).toBe(SCROLL_STATE);
    expect(document.activeElement).toBe(searchBox());
  });

  it("Enter with nothing highlighted does not pick a suggestion", () => {
    suggestionRows = groups([prefixRow("Mewtwo", 7)]);
    render(<Harness />);
    const input = searchBox();
    fireEvent.change(input, { target: { value: "mew" } });

    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    // No pick happened — still on the catalog, not an exact-name /search
    // (jsdom does not turn keyDown Enter into a form submit; the handler
    // simply did not preventDefault, which is what lets a browser submit).
    expect(loc()).toBe("/");
    // ...and the form's own submit still runs the plain typed-term search.
    fireEvent.submit(input.form!);
    expect(loc()).toBe("/search?q=mew");
  });

  it("Escape closes the dropdown", () => {
    suggestionRows = groups([prefixRow("Mewtwo", 7)]);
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
    suggestionRows = groups([prefixRow("Pikachu", 5)]);
    render(<Harness />);
    const input = searchBox();
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "pika" } });
    act(() => fireEvent.keyDown(input, { key: "ArrowDown" }));
    act(() => fireEvent.keyDown(input, { key: "Enter" }));
    expect(loc()).toBe("/search?q=Pikachu&exact=1&tab=cards");

    // A genuine keystroke after the pick — the live-search debounce effect
    // must route WITHOUT re-navigating to the exact URL first (no bounce) and
    // must strip `exact` out of the carried-over params.
    fireEvent.change(searchBox(), { target: { value: "Pikachu x" } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(loc()).toBe("/search?q=Pikachu+x&tab=cards");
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
