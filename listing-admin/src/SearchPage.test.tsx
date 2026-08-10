import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SearchPage from "./SearchPage";

const fetchSingles = vi.fn();
const fetchSealed = vi.fn();
const logZeroResult = vi.fn();

vi.mock("./pokemonDashboardGridFetch", async (orig) => {
  const actual = await orig<typeof import("./pokemonDashboardGridFetch")>();
  return {
    ...actual,
    fetchPokemonDashboardGrid: (...a: unknown[]) => fetchSingles(...a),
    fetchSealedDashboardGrid: (...a: unknown[]) => fetchSealed(...a),
  };
});

vi.mock("./searchTelemetry", () => ({
  logZeroResultSearch: (...a: unknown[]) => logZeroResult(...a),
}));

// Isolate the page's own logic (two sections, paging, zero-result logging) —
// CatalogGrid's internals are covered by its own suite.
vi.mock("./CatalogGrid", () => ({
  default: ({ isSealedMode, rows, totalRaw }: { isSealedMode: boolean; rows: unknown[]; totalRaw: number }) => (
    <div data-testid={isSealedMode ? "sealed-grid" : "singles-grid"}>
      {rows.length} rows / {totalRaw} total
    </div>
  ),
}));

vi.mock("./useCollection", () => ({
  useCollectionQuantities: () => ({ data: {} }),
  collectionKey: (id: string, f: string) => `${id}::${f}`,
}));
vi.mock("./useCollectionLots", () => ({
  useQuickAdjustLot: () => ({ mutate: vi.fn() }),
}));
vi.mock("./useIsOperator", () => ({
  useIsOperator: () => ({ isOperator: false, isOperatorReady: true }),
}));
vi.mock("./useSubscriptionTier", () => ({
  useSubscriptionTier: () => ({ tier: "free" }),
}));
vi.mock("./SignInPrompt", () => ({
  useSignInPrompt: () => ({ open: vi.fn(), element: null }),
}));

beforeEach(() => {
  fetchSingles.mockReset();
  fetchSealed.mockReset();
  logZeroResult.mockReset();
});

function harness(path: string): ReactElement {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <SearchPage session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("SearchPage", () => {
  it("shows Cards by default and switches to Sealed via the toggle, each counted", async () => {
    fetchSingles.mockResolvedValue({ rows: [{ id: "a" }, { id: "b" }], total: 42 });
    fetchSealed.mockResolvedValue({ rows: [{ id: "s1" }], total: 3 });

    render(harness("/search?q=charizard"));

    // Cards tab active by default; sealed grid not mounted, but its tab shows a
    // live count (both queries run regardless of which tab is visible).
    await waitFor(() => {
      expect(screen.getByTestId("singles-grid")).toHaveTextContent("2 rows / 42 total");
    });
    expect(screen.queryByTestId("sealed-grid")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Sealed products · 3/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Cards · 42/ })).toBeInTheDocument();
    expect(screen.getByText(/Results for/)).toBeInTheDocument();

    // Switching surfaces the sealed grid and hides the cards one.
    fireEvent.click(screen.getByRole("tab", { name: /Sealed products/ }));
    expect(screen.getByTestId("sealed-grid")).toHaveTextContent("1 rows / 3 total");
    expect(screen.queryByTestId("singles-grid")).not.toBeInTheDocument();

    // singles searches by relevance, sealed by name
    expect(fetchSingles).toHaveBeenCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ name: "charizard", sort: "relevance" }) }),
    );
  });

  it("logs a zero-result event per section when both come back empty", async () => {
    fetchSingles.mockResolvedValue({ rows: [], total: 0 });
    fetchSealed.mockResolvedValue({ rows: [], total: 0 });

    render(harness("/search?q=zzzznope"));

    await waitFor(() => {
      expect(logZeroResult).toHaveBeenCalledWith(
        expect.objectContaining({ query: "zzzznope", catalogMode: "singles" }),
      );
    });
    expect(logZeroResult).toHaveBeenCalledWith(
      expect.objectContaining({ query: "zzzznope", catalogMode: "sealed" }),
    );
  });

  it("does not fetch or render sections without a query", async () => {
    render(harness("/search"));
    expect(screen.getByText(/Type a card name/)).toBeInTheDocument();
    expect(screen.queryByTestId("singles-grid")).not.toBeInTheDocument();
    expect(fetchSingles).not.toHaveBeenCalled();
    expect(fetchSealed).not.toHaveBeenCalled();
  });
});
