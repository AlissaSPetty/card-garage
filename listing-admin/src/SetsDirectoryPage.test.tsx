import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SetsDirectoryPage from "./SetsDirectoryPage";

const mockRpc = vi.fn();
const mockFrom = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    rpc: (...a: unknown[]) => mockRpc(...a),
    from: (...a: unknown[]) => mockFrom(...a),
  },
}));

// The drill-in reuses the whole dashboard grid — stub it so this suite exercises
// only the directory + drill-in wiring (PokemonDashboard has its own suite).
vi.mock("./PokemonDashboard", () => ({
  default: () => <div>dashboard-stub</div>,
}));

// Domain switch lives in the header; force Cards for the directory test.
vi.mock("./domainScope", () => ({
  useDomain: () => ["cards", vi.fn()],
}));

// Sealed fetch is imported but never called on the Cards domain — stub so the
// module resolves without the real Supabase-backed path.
vi.mock("./pokemonDashboardGridFetch", () => ({
  fetchSealedDashboardGrid: vi.fn(),
}));

beforeEach(() => {
  mockRpc.mockReset();
  mockFrom.mockReset();

  mockRpc.mockImplementation((name: string) => {
    if (name === "newest_default_grid_group_filters") {
      return Promise.resolve({
        data: [{ series_group: "base", card_set: "Base Set" }],
        error: null,
      });
    }
    if (name === "list_pokemon_series_groups") {
      return Promise.resolve({
        data: [
          {
            group_key: "base",
            display_name: "Base",
            tier: "main",
            sort_newest: "1999-01-09",
            series_values: ["Base Series"],
          },
        ],
        error: null,
      });
    }
    return Promise.resolve({ data: [], error: null });
  });

  mockFrom.mockImplementation((table: string) => {
    if (table === "pokemon_card_set_summary") {
      return {
        select: vi.fn().mockResolvedValue({
          data: [
            { series: "Base Series", card_set: "Base Set", sort_newest: "1999-01-09" },
            { series: "Base Series", card_set: "Jungle", sort_newest: "1999-06-16" },
          ],
          error: null,
        }),
      };
    }
    if (table === "pokemon_card_images") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({
                data: [{ name: "Charizard", image_url: null, set_release_date: "1999-01-09" }],
                error: null,
              }),
            }),
          }),
        }),
      };
    }
    return { select: vi.fn().mockResolvedValue({ data: [], error: null }) };
  });
});

function harness(path: string): ReactElement {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <SetsDirectoryPage
          session={null}
          theme="light"
          setTheme={() => {}}
          onSignOut={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("SetsDirectoryPage", () => {
  it("renders the Latest / Upcoming / Past directory for the Cards domain", async () => {
    render(harness("/sets"));

    // Featured latest set (from newest_default_grid_group_filters).
    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Browse the set/ })).toBeInTheDocument();
    });
    expect(screen.getByRole("heading", { name: "Latest" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Upcoming" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Past sets" })).toBeInTheDocument();

    // No upcoming feed → honest empty note, never a fabricated set.
    expect(screen.getByText("No upcoming sets announced yet.")).toBeInTheDocument();

    // The past list carries the non-featured set as a drill-in link.
    await waitFor(() => {
      const past = screen.getByRole("link", { name: /Jungle/ });
      expect(past).toHaveAttribute("href", expect.stringContaining("/sets?set=Jungle"));
    });
  });

  it("renders the drill-in (reused dashboard grid) for ?set=", async () => {
    render(harness("/sets?set=Base%20Set&mode=singles&series=base"));

    expect(await screen.findByText("dashboard-stub")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /All sets/ })).toHaveAttribute("href", "/sets");
    expect(screen.getByRole("link", { name: /View checklist/ })).toHaveAttribute(
      "href",
      "/set?set=Base%20Set",
    );
  });
});
