/**
 * Routing-shell tests for public browsing (2026-07-16): logged-out visitors
 * reach browse routes, personal routes bounce to /auth?next=, and /auth
 * returns to next once a session exists. App.tsx's real page components are
 * stubbed — these tests exercise only the Routes/RequireSession/AuthRoute
 * wiring.
 */
import type { Session } from "@supabase/supabase-js";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

let mockSession: Session | null = null;

vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(() =>
        Promise.resolve({ data: { session: mockSession } }),
      ),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
      signOut: vi.fn(),
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

vi.mock("./queryClient", () => ({
  queryClient: { prefetchQuery: vi.fn() },
}));

vi.mock("./useIsOperator", () => ({
  useIsOperator: () => ({ isOperator: false, isOperatorReady: true }),
}));

// The global header is chrome, not part of the routing under test — stub it so
// its data hooks (tier/profile/badges) don't need Supabase plumbing here.
vi.mock("./SiteHeader", () => ({ default: () => null }));

// Likewise the feedback sheet: covered by FeedbackDialog.test.tsx.
vi.mock("./addCard", () => ({
  AddCardProvider: ({ children }: { children: React.ReactNode }) => children,
  useAddCard: () => ({ openAdd: () => {}, quantityOf: () => 0, canAdd: true }),
}));
vi.mock("./FeedbackDialog", () => ({ default: () => null }));

// Stub every page so the shell renders without Supabase/query plumbing.
vi.mock("./HomePage", () => ({
  default: () => <div>home-page</div>,
}));
vi.mock("./CatalogPage", () => ({
  default: () => <div>catalog-page</div>,
}));
vi.mock("./BoxesPage", () => ({ default: () => <div>boxes-page</div> }));
vi.mock("./AuthPage", () => ({
  default: () => <div>auth-page</div>,
}));
vi.mock("./CardDetailPage", () => ({
  default: () => <div>card-detail-page</div>,
}));
vi.mock("./AdminPage", () => ({ default: () => <div>admin-page</div> }));
vi.mock("./AlertsPage", () => ({ default: () => <div>alerts-page</div> }));
vi.mock("./CollectionPage", () => ({
  default: () => <div>collection-page</div>,
}));
vi.mock("./SettingsPage", () => ({
  default: () => <div>settings-page</div>,
}));
vi.mock("./SetCompletionPage", () => ({
  default: () => <div>set-completion-page</div>,
}));
vi.mock("./ResetPasswordPage", () => ({
  default: () => <div>reset-password-page</div>,
}));
vi.mock("./SearchPage", () => ({
  default: () => <div>search-page</div>,
}));
vi.mock("./DealsPage", () => ({ default: () => <div>deals-page</div> }));
vi.mock("./SetsDirectoryPage", () => ({
  default: () => <div>sets-directory-page</div>,
}));

import { useLocation } from "react-router-dom";
function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="location">
      {location.pathname + location.search + location.hash}
    </div>
  );
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <LocationProbe />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockSession = null;
  vi.stubEnv("VITE_SUPABASE_URL", "http://localhost");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon");
});

describe("App routing — logged out (public browsing)", () => {
  it("renders the Home dashboard at / without a session", async () => {
    renderAt("/");
    await waitFor(() => {
      expect(screen.getByText("home-page")).toBeInTheDocument();
    });
  });

  it("renders a card detail page without a session", async () => {
    renderAt("/card/abc123");
    await waitFor(() => {
      expect(screen.getByText("card-detail-page")).toBeInTheDocument();
    });
  });

  it("renders /collection without a session (it has its own signed-out page)", async () => {
    renderAt("/collection");
    await waitFor(() => {
      expect(screen.getByText("collection-page")).toBeInTheDocument();
    });
  });

  it.each(["all", "wishlist", "import"])("sends /collection/%s to sign in", async (page) => {
    renderAt(`/collection/${page}`);
    await waitFor(() => {
      expect(screen.getByTestId("location")).toHaveTextContent(`/auth?next=%2Fcollection%2F${page}`);
    });
  });

  it("redirects /alerts likewise", async () => {
    renderAt("/alerts");
    await waitFor(() => {
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/auth?next=%2Falerts",
      );
    });
  });

  it("redirects /admin to /auth?next=%2Fadmin", async () => {
    renderAt("/admin");
    await waitFor(() => {
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/auth?next=%2Fadmin",
      );
    });
  });

  it("shows AuthPage at /auth", async () => {
    renderAt("/auth");
    await waitFor(() => {
      expect(screen.getByText("auth-page")).toBeInTheDocument();
    });
  });

  it("renders the search page at /search without a session (public)", async () => {
    renderAt("/search?q=charizard");
    await waitFor(() => {
      expect(screen.getByText("search-page")).toBeInTheDocument();
    });
    expect(screen.getByTestId("location")).toHaveTextContent("/search?q=charizard");
  });

  it.each([
    ["/catalog", "catalog-page"],
    ["/sets/boxes?set=Jungle", "boxes-page"],
    ["/set?set=Jungle", "set-completion-page"],
  ])("renders %s without a session (public)", async (path, marker) => {
    renderAt(path);
    expect(await screen.findByText(marker)).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(path);
  });

  it("renders the sets directory at /sets without a session (public)", async () => {
    renderAt("/sets");
    await waitFor(() => {
      expect(screen.getByText("sets-directory-page")).toBeInTheDocument();
    });
    expect(screen.getByTestId("location")).toHaveTextContent("/sets");
  });

  it("sends an unknown path to Home (catch-all → /)", async () => {
    renderAt("/totally-unknown-path");
    await waitFor(() => {
      expect(screen.getByText("home-page")).toBeInTheDocument();
    });
    expect(screen.getByTestId("location")).toHaveTextContent("/");
  });
});

describe("App routing — signed in", () => {
  beforeEach(() => {
    mockSession = { user: { id: "u1", email: "a@b.com" } } as Session;
  });

  it("/auth?next=/collection navigates straight to the collection page", async () => {
    renderAt("/auth?next=%2Fcollection");
    await waitFor(() => {
      expect(screen.getByText("collection-page")).toBeInTheDocument();
    });
    expect(screen.getByTestId("location")).toHaveTextContent("/collection");
  });

  it("/auth with a hostile next lands on / (open-redirect guard)", async () => {
    renderAt(`/auth?next=${encodeURIComponent("//evil.com")}`);
    await waitFor(() => {
      expect(screen.getByText("home-page")).toBeInTheDocument();
    });
    expect(screen.getByTestId("location")).toHaveTextContent("/");
  });

  it("/collection renders directly with a session", async () => {
    renderAt("/collection");
    await waitFor(() => {
      expect(screen.getByText("collection-page")).toBeInTheDocument();
    });
  });

  it("/billing redirects to the settings Plan & billing section", async () => {
    renderAt("/billing");
    await waitFor(() => {
      expect(screen.getByText("settings-page")).toBeInTheDocument();
    });
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/settings#set-sec-plan",
    );
  });

  it("signed-in non-operator at /admin bounces to /", async () => {
    renderAt("/admin");
    await waitFor(() => {
      expect(screen.getByText("home-page")).toBeInTheDocument();
    });
  });
});
