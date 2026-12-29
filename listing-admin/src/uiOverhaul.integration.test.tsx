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
 * search + the alerts %-disabled contract —
 * not re-testing AlertsPage/CollectionPage/etc, which have their own suites.
 */
import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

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
    "gt",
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
  useAlertsBadgeCount: () => 0,
}));
vi.mock("./activeCollection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./activeCollection")>()),
  useActiveCollection: () => ({
    collectionId: null,
    binderId: null,
    collection: null,
    isPersonal: true,
    isResolving: false,
  }),
}));

vi.mock("./useDealFinder", () => ({
  DEFAULT_DEAL_FILTERS: {},
  useDealFinder: () => ({ data: [], isPending: false, error: null }),
}));

// Chrome / pages outside this file's scope — stub to marker divs, mirroring
// App.test.tsx. HomePage and SetsDirectoryPage are deliberately NOT stubbed:
// they're the two new routes under test.
vi.mock("./addCard", () => ({
  AddCardProvider: ({ children }: { children: React.ReactNode }) => children,
  useAddCard: () => ({ openAdd: () => {}, quantityOf: () => 0, canAdd: true }),
}));
vi.mock("./FeedbackDialog", () => ({ default: () => null }));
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
// 1. Shell/nav
// ---------------------------------------------------------------------------
describe("App shell — nav", () => {
  it("renders the five places on a public browse route", async () => {
    renderApp("/deals");
    await waitFor(() => {
      expect(screen.getByText("deals-page")).toBeInTheDocument();
    });
    for (const name of ["Home", "Sets", "Search", "Collection", "Deals"]) {
      expect(screen.getAllByRole("link", { name }).length).toBeGreaterThan(0);
    }
    expect(screen.queryByRole("button", { name: "Sealed" })).toBeNull();
  });

  it.each(["/auth", "/reset-password"])("shows no header or bottom nav on %s", async (path) => {
    renderApp(path);
    await waitFor(() => {
      expect(screen.getByText(/auth-page|reset-password-page/)).toBeInTheDocument();
    });
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(screen.queryByRole("banner")).toBeNull();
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
    // The page is its own chunk, so its import settles a little later.
    await vi.waitFor(() => expect(screen.getByText("search-page")).toBeInTheDocument());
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
      expect(screen.getByRole("heading", { name: "Skip the estimate. See the trade." })).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Start your collection" })).toHaveAttribute("href", "/auth");
  });

  it("renders the Sets directory at /sets", async () => {
    renderApp("/sets");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Sets", level: 1 })).toBeInTheDocument();
    });
    expect(screen.getByRole("heading", { name: "Past sets" })).toBeInTheDocument();
  });

  it("redirects an unknown path to Home (catch-all → /)", async () => {
    renderApp("/totally-unknown-path");
    await waitFor(() => {
      expect(loc()).toBe("/");
    });
    expect(screen.getByRole("heading", { name: "Skip the estimate. See the trade." })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// 6. Alerts (D9)
//
// Creating an alert (the dollar threshold it sends) is covered at the unit
// level by alerts/AlertSheet.test.tsx.
// ---------------------------------------------------------------------------
