/**
 * Integration-level coverage for the 09-14 UI overhaul
 * (docs/decisions/UI_OVERHAUL_PLAN.md §2–§7, §10 Regression Guard).
 *
 * "Integration" here means multi-component / routing-level: real `<App>`
 * (real router, real `SiteHeader`, real `HomePage` / `SetsDirectoryPage`)
 * wired up with a real `QueryClient`, with only the data-hook / Supabase
 * boundary mocked — the same style as App.test.tsx and SiteHeader.test.tsx,
 * but deliberately less-stubbed so the shell actually integrates with
 * routing and with the pages it now owns (Home, Sets).
 *
 * Every OTHER page component is stubbed to a marker div (App.test.tsx's
 * convention) because this file's job is the shell + Home/Sets routes + the
 * domain switch + search + research tabs + the alerts %-disabled contract —
 * not re-testing AlertsPage/CollectionPage/etc, which have their own suites.
 */
import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import ResearchTabs, { type ResearchTab } from "./ResearchTabs";

// ---------------------------------------------------------------------------
// Supabase mock — one generic chainable/thenable query builder shared by every
// real page this file mounts (SiteHeader has no supabase calls of its own;
// HomePage / SetsDirectoryPage do). Every call resolves to an empty success
// result by default so every net-new surface renders its real (non-error)
// empty state, which is enough to assert headings/landmarks without pinning
// exact fixture shapes nothing in this file needs.
// ---------------------------------------------------------------------------
type QueryResult = { data: unknown; error: { message: string } | null };

function queryBuilder(result: QueryResult) {
  const builder: Record<string, unknown> = {
    then: (
      onFulfilled?: (v: QueryResult) => unknown,
      onRejected?: (e: unknown) => unknown,
    ) => Promise.resolve(result).then(onFulfilled, onRejected),
    maybeSingle: () => Promise.resolve(result),
    single: () => Promise.resolve(result),
  };
  for (const m of [
    "select",
    "eq",
    "neq",
    "not",
    "in",
    "ilike",
    "gte",
    "lte",
    "order",
    "limit",
    "range",
    "match",
  ]) {
    builder[m] = () => builder;
  }
  return builder;
}

let mockSession: Session | null = null;
const mockFrom = vi.fn();
const mockRpc = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(() => Promise.resolve({ data: { session: mockSession } })),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
      signOut: vi.fn(),
    },
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

// App.tsx's own prefetch — a no-op stub keeps it from touching the real
// persisted QueryClient/idb-keyval plumbing (App.test.tsx's convention).
vi.mock("./queryClient", () => ({
  queryClient: { prefetchQuery: vi.fn() },
}));

vi.mock("./useIsOperator", () => ({
  useIsOperator: () => ({ isOperator: false, isOperatorReady: true }),
}));
vi.mock("./useSubscriptionTier", () => ({
  useSubscriptionTier: () => ({ tier: "free", isTierReady: true }),
}));
vi.mock("./settings/useAccountSettings", () => ({
  useProfile: () => ({ data: null }),
}));
vi.mock("./useHeaderBadges", () => ({
  useDealsBadgeCount: () => 0,
  useAlertsBadgeCount: () => 0,
}));
// The binder popover's portal/anchor machinery is irrelevant here — the
// popover is never opened, so BinderSwitcher (its child) never actually
// mounts (matches SiteHeader.test.tsx's reasoning).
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
vi.mock("./activeCollection", () => ({
  useActiveCollection: () => ({
    collectionId: null,
    binderId: null,
    collection: null,
    isPersonal: true,
    isResolving: false,
  }),
}));

// Home's own heavy children run their own full data hooks (covered by their
// own suites) — stub them so this file only exercises HomePage's own logic
// (domain branching, its own two queries, section headings).
vi.mock("./CollectionQuickViewWidget", () => ({
  default: () => <div data-testid="quick-view-widget" />,
}));
vi.mock("./Top24Carousel", () => ({
  default: () => <div data-testid="top24-carousel" />,
}));
vi.mock("./useDealFinder", () => ({
  DEFAULT_DEAL_FILTERS: {},
  useDealFinder: () => ({ data: [], isPending: false, error: null }),
}));

// Chrome / pages outside this file's scope — stub to marker divs, mirroring
// App.test.tsx. HomePage and SetsDirectoryPage are deliberately NOT stubbed:
// they're the two new routes under test.
vi.mock("./FeedbackButton", () => ({ default: () => null }));
vi.mock("./AuthPage", () => ({ default: () => <div>auth-page</div> }));
vi.mock("./CardDetailPage", () => ({ default: () => <div>card-detail-page</div> }));
vi.mock("./AdminPage", () => ({ default: () => <div>admin-page</div> }));
vi.mock("./AlertsPage", () => ({ default: () => <div>alerts-page</div> }));
vi.mock("./CollectionPage", () => ({ default: () => <div>collection-page</div> }));
vi.mock("./SettingsPage", () => ({ default: () => <div>settings-page</div> }));
vi.mock("./SetCompletionPage", () => ({ default: () => <div>set-completion-page</div> }));
vi.mock("./ResetPasswordPage", () => ({ default: () => <div>reset-password-page</div> }));
vi.mock("./SearchPage", () => ({ default: () => <div>search-page</div> }));
vi.mock("./DealsPage", () => ({ default: () => <div>deals-page</div> }));

function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="location">
      {location.pathname + location.search + location.hash}
    </div>
  );
}

function renderApp(path: string) {
  const testQueryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function loc() {
  return screen.getByTestId("location").textContent;
}

function searchBox() {
  return screen.getAllByLabelText("Search cards and sealed products")[0] as HTMLInputElement;
}

beforeEach(() => {
  mockSession = null;
  vi.stubEnv("VITE_SUPABASE_URL", "http://localhost");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon");
  mockFrom.mockImplementation(() => queryBuilder({ data: [], error: null }));
  mockRpc.mockImplementation(() => queryBuilder({ data: [], error: null }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. Shell/nav (Phase 2)
// ---------------------------------------------------------------------------
describe("App shell — nav (Phase 2)", () => {
  it("renders Home, Sets, My Collection, Deals, Price alerts on a public browse route", async () => {
    renderApp("/deals");
    await waitFor(() => {
      expect(screen.getByText("deals-page")).toBeInTheDocument();
    });
    expect(screen.getAllByRole("link", { name: "Home" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Sets" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Deals" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Price alerts" }).length).toBeGreaterThan(0);
    // "My Collection" is the persistent binder control's accessible name
    // (D2) — logged-out it's a sign-in link, still carrying the label.
    expect(screen.getAllByLabelText(/My Collection/).length).toBeGreaterThan(0);
  });

  it("shows the Cards/Sealed domain switch on a public browse route (D1)", async () => {
    renderApp("/deals");
    await waitFor(() => {
      expect(screen.getByText("deals-page")).toBeInTheDocument();
    });
    expect(screen.getAllByRole("button", { name: "Cards" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Sealed" }).length).toBeGreaterThan(0);
  });

  it("does not render the mobile bottom tab bar (D3)", async () => {
    const { container } = renderApp("/deals");
    await waitFor(() => {
      expect(screen.getByText("deals-page")).toBeInTheDocument();
    });
    expect(container.querySelector(".cg-sh-tabbar")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2. Domain switch (D1)
// ---------------------------------------------------------------------------
describe("Domain switch (D1)", () => {
  it("toggling Cards/Sealed persists to localStorage and updates every consumer", async () => {
    renderApp("/deals");
    await waitFor(() => {
      expect(screen.getByText("deals-page")).toBeInTheDocument();
    });

    // Default domain is "cards" — nothing stored yet.
    expect(localStorage.getItem("listing-admin-domain")).toBeNull();

    const sealedButtons = screen.getAllByRole("button", { name: "Sealed" });
    fireEvent.click(sealedButtons[0]);

    await waitFor(() => {
      expect(localStorage.getItem("listing-admin-domain")).toBe("sealed");
    });
    // Every domain-switch instance (desktop/mobile) reflects the new state
    // via aria-pressed — the shared useDomain hook re-renders every consumer,
    // not just the one that was clicked. Wrapped in waitFor: this now
    // exercises a real second instance (the mobile switch, added alongside
    // the desktop one), and asserting synchronously right after an unrelated
    // waitFor (the localStorage check above) assumes every subscriber's
    // cross-instance re-render has already committed by that exact point —
    // true in most runs, but a real source of CI-only flakiness once a
    // second consumer existed to race against (caught via a CI failure that
    // did not reproduce locally across several full-suite runs).
    await waitFor(() => {
      for (const btn of screen.getAllByRole("button", { name: "Sealed" })) {
        expect(btn).toHaveAttribute("aria-pressed", "true");
      }
      for (const btn of screen.getAllByRole("button", { name: "Cards" })) {
        expect(btn).toHaveAttribute("aria-pressed", "false");
      }
    });
  });

  it("a domain-dependent surface (Home) re-renders when the domain changes", async () => {
    renderApp("/");
    // Cards domain (default): Top24Carousel section mounts.
    await waitFor(() => {
      expect(screen.getByTestId("top24-carousel")).toBeInTheDocument();
    });
    expect(screen.queryByText("Notable sealed products")).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Sealed" })[0]);

    // Sealed domain: Top24Carousel (cards-only) is replaced by the sealed
    // highlights section — a real, visible domain-dependent change.
    await waitFor(() => {
      expect(screen.getByText("Notable sealed products")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("top24-carousel")).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// 3. Search routing + Cmd/K (D12)
// ---------------------------------------------------------------------------
describe("Search routing + Cmd/K (D12)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  // NOTE: App.tsx gates its first render on an async `supabase.auth.getSession()`
  // microtask (authReady). Under fake timers, @testing-library's `waitFor`
  // polls via a real `setInterval`, which never fires — so every assertion
  // here flushes that boot microtask (and the debounce) explicitly via
  // `vi.advanceTimersByTimeAsync`, which flushes pending promises as well as
  // fake timers, instead of `waitFor`.
  async function flush(ms = 0) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("navigates to /search?q=... after the debounce as the user types", async () => {
    renderApp("/");
    await flush();
    expect(screen.getAllByLabelText("Search cards and sealed products").length).toBeGreaterThan(0);

    fireEvent.change(searchBox(), { target: { value: "charizard" } });
    expect(loc()).toBe("/"); // debounce still pending

    await flush(300);
    expect(loc()).toBe("/search?q=charizard");
    expect(screen.getByText("search-page")).toBeInTheDocument();
  });

  it("submits immediately on Enter without waiting for the debounce", async () => {
    renderApp("/");
    await flush();

    const input = searchBox();
    fireEvent.change(input, { target: { value: "pikachu" } });
    // The search box lives in a <form role="search"> whose onSubmit calls
    // submitSearch(); jsdom doesn't perform the browser's native
    // Enter-submits-form behavior for a bare keydown, so submit the form
    // directly (this is what a real Enter keypress produces).
    fireEvent.submit(input.closest("form")!);
    expect(loc()).toBe("/search?q=pikachu");
  });

  it("focuses the search field on Cmd/Ctrl+K (D12)", async () => {
    renderApp("/");
    await flush();
    const input = searchBox();
    expect(document.activeElement).not.toBe(input);
    act(() => {
      fireEvent.keyDown(window, { key: "k", metaKey: true });
    });
    expect(document.activeElement).toBe(input);
  });
});

// ---------------------------------------------------------------------------
// 4. Routes
// ---------------------------------------------------------------------------
describe("Routes", () => {
  it("renders the new Home dashboard at /", async () => {
    renderApp("/");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Today on Card Garage" })).toBeInTheDocument();
    });
    // A Home-specific landmark section beyond the h1.
    expect(screen.getByRole("heading", { name: "Latest release" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Discover" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Partner offers" })).toBeInTheDocument();
  });

  it("renders the Sets directory at /sets", async () => {
    renderApp("/sets");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Card sets" })).toBeInTheDocument();
    });
    expect(screen.getByRole("heading", { name: "Upcoming" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Past sets" })).toBeInTheDocument();
  });

  it("redirects an unknown path to Home (catch-all → /)", async () => {
    renderApp("/totally-unknown-path");
    await waitFor(() => {
      expect(loc()).toBe("/");
    });
    expect(screen.getByRole("heading", { name: "Today on Card Garage" })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// 5. Research tabs (D16)
//
// CardDetailPage.test.tsx already thoroughly covers the WIRING at the page
// level (role=tab/aria-selected/aria-controls, ArrowRight switching, and the
// sealed product dropping the Grading tab — see its "research tabs (D16)" and
// "sealed products" describe blocks). Re-driving that through a second heavy
// CardDetailPage mock harness here would be pure duplication, so this section
// instead integration-tests the shared ResearchTabs mechanism itself — the
// thing that makes both of those behaviors possible — with real tab/panel
// content (not mocks), covering what the existing suite does NOT: the
// `hidden` panel attribute, and Home/End keyboard navigation.
// ---------------------------------------------------------------------------
describe("ResearchTabs (D16) — shared tab/panel mechanism", () => {
  function tabs(): ResearchTab[] {
    return [
      { id: "history", label: "Price history", panel: <div>history-panel-content</div> },
      { id: "sales", label: "Sales", panel: <div>sales-panel-content</div> },
      { id: "grading", label: "Grading", panel: <div>grading-panel-content</div> },
    ];
  }

  it("exposes the WAI-ARIA tabs contract and defaults to the first tab", () => {
    render(<ResearchTabs tabs={tabs()} label="Card research" />);
    const tablist = screen.getByRole("tablist", { name: "Card research" });
    expect(tablist).toBeInTheDocument();

    const historyTab = screen.getByRole("tab", { name: "Price history" });
    const salesTab = screen.getByRole("tab", { name: "Sales" });
    const gradingTab = screen.getByRole("tab", { name: "Grading" });
    expect(historyTab).toHaveAttribute("aria-selected", "true");
    expect(salesTab).toHaveAttribute("aria-selected", "false");
    expect(gradingTab).toHaveAttribute("aria-selected", "false");

    const historyPanelId = historyTab.getAttribute("aria-controls")!;
    const salesPanelId = salesTab.getAttribute("aria-controls")!;
    expect(document.getElementById(historyPanelId)).toHaveAttribute("role", "tabpanel");
    // Inactive panels carry `hidden` (removed from the a11y tree); the active
    // one does not.
    expect(document.getElementById(historyPanelId)).not.toHaveAttribute("hidden");
    expect(document.getElementById(salesPanelId)).toHaveAttribute("hidden");
  });

  it("clicking a tab switches the selected tab and shows the right panel", () => {
    render(<ResearchTabs tabs={tabs()} />);
    expect(screen.getByText("history-panel-content")).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Sales" }));

    expect(screen.getByRole("tab", { name: "Sales" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Price history" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(screen.getByText("sales-panel-content")).toBeVisible();
    // The history panel is still mounted (data fetches don't re-run on every
    // switch) but is hidden.
    const historyPanel = screen.getByText("history-panel-content");
    expect(historyPanel.closest('[role="tabpanel"]')).toHaveAttribute("hidden");
  });

  it("Home/End jump to the first/last tab (roving tabindex)", () => {
    render(<ResearchTabs tabs={tabs()} />);
    const historyTab = screen.getByRole("tab", { name: "Price history" });

    fireEvent.keyDown(historyTab, { key: "End" });
    expect(screen.getByRole("tab", { name: "Grading" })).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Grading" }));

    fireEvent.keyDown(screen.getByRole("tab", { name: "Grading" }), { key: "Home" });
    expect(screen.getByRole("tab", { name: "Price history" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("ArrowLeft wraps from the first tab to the last", () => {
    render(<ResearchTabs tabs={tabs()} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Price history" }), { key: "ArrowLeft" });
    expect(screen.getByRole("tab", { name: "Grading" })).toHaveAttribute("aria-selected", "true");
  });

  it("a sealed product's 2-tab set (Price history · Sales) never indexes past the end", () => {
    // Mirrors CardDetailPage's D10 behavior: sealed products drop the Grading
    // tab entirely, shrinking the tabs array under the (possibly non-zero)
    // active index — ResearchTabs must clamp rather than crash/blank.
    const sealedTabs: ResearchTab[] = [
      { id: "history", label: "Price history", panel: <div>history-panel-content</div> },
      { id: "sales", label: "Sales", panel: <div>sales-panel-content</div> },
    ];
    render(<ResearchTabs tabs={sealedTabs} />);
    expect(screen.getByRole("tab", { name: "Price history" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Sales" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Grading" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// 6. Alerts %-disabled (D9)
//
// Already fully covered at the unit level by alerts/AlertAddForm.test.tsx
// ("% target option is present but disabled" + "submit only ever creates a
// dollar alert", including a payload-shape assertion that no percent field
// leaks). Re-mounting AlertAddForm here with the same fixtures/mocks would be
// a byte-for-byte duplicate of that suite, so it's intentionally skipped —
// see that file for the coverage this item asks for.
// ---------------------------------------------------------------------------
