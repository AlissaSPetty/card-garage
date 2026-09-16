import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

// TCGdex set images. Absence is the normal case (68 of ~217 sets carry none),
// so the default is an empty map and each test opts in. useSetImagesQuery
// always resolves (data is never undefined) so the "hide special edition
// sets" filter in SetsDirectoryPage sees an already-resolved map, matching
// what these tests' setImages Map already represents.
let setImages = new Map<string, { logoUrl?: string; symbolUrl?: string }>();
vi.mock("./useSetImages", () => ({
  useSetImages: () => setImages,
  useSetImagesQuery: () => ({ data: setImages }),
  EMPTY_SET_IMAGES: new Map(),
}));

beforeEach(() => {
  setImages = new Map();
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
      const limitMock = vi.fn().mockResolvedValue({
        data: [{ name: "Charizard", image_url: null, set_release_date: "1999-01-09", card_number: "4/102", tcgplayer_price_cents: 5000, id: "abc" }],
        error: null,
      });
      const orderMock = vi.fn().mockReturnValue({ limit: limitMock });
      const neqMock = vi.fn().mockReturnValue({ order: orderMock });
      const notMock = vi.fn().mockReturnValue({ neq: neqMock });
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({ not: notMock }),
        }),
      };
    }
    // Generic builder stub: supports arbitrary .method() chains ending in a promise.
    const chainable: Record<string, unknown> = {};
    const stub = vi.fn().mockReturnValue(chainable);
    ["select","eq","neq","not","or","order","limit","lte","maybeSingle","single"].forEach(
      m => { chainable[m] = stub; }
    );
    (chainable as { then: (r: (v: {data: null; error: null}) => unknown) => Promise<unknown> }).then =
      (resolve) => Promise.resolve({ data: null, error: null }).then(resolve);
    return { select: stub };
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
    // Jungle carries a TCGdex image, so it survives the default
    // "hide special edition sets" filter and this test can assert on the
    // page's base structure independent of that filter.
    setImages = new Map([["Jungle", { symbolUrl: "https://img/jungle-sym.webp" }]]);
    render(harness("/sets"));

    // Featured latest set (from newest_default_grid_group_filters).
    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Browse Set/ })).toBeInTheDocument();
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

  it("always shows an upcoming set even with no TCGdex image, filter checked or not", async () => {
    // Override the shared fixture: add a future-dated set with NO entry in
    // setImages. "Hide Special Edition Sets" only ever scopes Past sets.
    mockFrom.mockImplementation((table: string) => {
      if (table === "pokemon_card_set_summary") {
        return {
          select: vi.fn().mockResolvedValue({
            data: [
              { series: "Base Series", card_set: "Base Set", sort_newest: "1999-01-09" },
              { series: "Base Series", card_set: "Future Set", sort_newest: "2099-01-01" },
            ],
            error: null,
          }),
        };
      }
      if (table === "pokemon_card_images") {
        const limitMock = vi.fn().mockResolvedValue({
          data: [{ name: "Charizard", image_url: null, set_release_date: "1999-01-09", card_number: "4/102", tcgplayer_price_cents: 5000, id: "abc" }],
          error: null,
        });
        const orderMock = vi.fn().mockReturnValue({ limit: limitMock });
        const neqMock = vi.fn().mockReturnValue({ order: orderMock });
        const notMock = vi.fn().mockReturnValue({ neq: neqMock });
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({ not: notMock }),
          }),
        };
      }
      const chainable: Record<string, unknown> = {};
      const stub = vi.fn().mockReturnValue(chainable);
      ["select","eq","neq","not","or","order","limit","lte","maybeSingle","single"].forEach(
        m => { chainable[m] = stub; }
      );
      (chainable as { then: (r: (v: {data: null; error: null}) => unknown) => Promise<unknown> }).then =
        (resolve) => Promise.resolve({ data: null, error: null }).then(resolve);
      return { select: stub };
    });

    render(harness("/sets"));

    expect(screen.getByRole("checkbox", { name: /Hide Special Edition Sets/i })).toBeChecked();
    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Future Set/ })).toBeInTheDocument();
    });
  });

  it("hides a set with no TCGdex image by default, and shows it once unchecked", async () => {
    // setImages stays empty — Jungle has no logo/symbol, i.e. it isn't a
    // TCGdex-catalogued major release.
    render(harness("/sets"));

    expect(screen.getByRole("checkbox", { name: /Hide Special Edition Sets/i })).toBeChecked();
    await waitFor(() => {
      expect(
        screen.getByText(/No major-release sets to show — try unchecking/),
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole("link", { name: /Jungle/ })).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: /Hide Special Edition Sets/i }));

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Jungle/ })).toBeInTheDocument();
    });
  });

  it("renders a past set's logo as its tile art, preferring logo over symbol", async () => {
    setImages = new Map([
      ["Jungle", { logoUrl: "https://img/jungle-logo.webp", symbolUrl: "https://img/jungle-sym.webp" }],
    ]);
    const { container } = render(harness("/sets"));

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Jungle/ })).toBeInTheDocument();
    });
    const art = container.querySelector<HTMLImageElement>(".cg-sets-tile-art img.cg-sets-tile-logo");
    expect(art).not.toBeNull();
    expect(art).toHaveAttribute("src", "https://img/jungle-logo.webp");
    // Logo, not symbol → no size-down modifier.
    expect(art).not.toHaveClass("cg-sets-tile-logo--symbol");
    // The gradient placeholder must give way rather than render behind it.
    expect(container.querySelector(".cg-sets-tile-art .db-grad-art")).toBeNull();
    // Decorative — the tile body still carries the set name, so the link's
    // accessible name is unchanged.
    expect(art).toHaveAttribute("aria-hidden");
  });

  it("falls back to the symbol (sized down) when a set has no logo", async () => {
    setImages = new Map([["Jungle", { symbolUrl: "https://img/jungle-sym.webp" }]]);
    const { container } = render(harness("/sets"));

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Jungle/ })).toBeInTheDocument();
    });
    const art = container.querySelector<HTMLImageElement>(".cg-sets-tile-art img.cg-sets-tile-logo");
    expect(art).toHaveAttribute("src", "https://img/jungle-sym.webp");
    expect(art).toHaveClass("cg-sets-tile-logo--symbol");
  });

  it("falls back to the gradient placeholder when a set has no image at all", async () => {
    const { container } = render(harness("/sets"));

    // Jungle has no TCGdex image, so the default filter hides it — uncheck
    // to reach the tile and exercise its own fallback rendering.
    await waitFor(() => {
      expect(screen.getByRole("checkbox", { name: /Hide Special Edition Sets/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Hide Special Edition Sets/i }));

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Jungle/ })).toBeInTheDocument();
    });
    expect(container.querySelector(".cg-sets-tile-art img.cg-sets-tile-logo")).toBeNull();
    expect(container.querySelector(".cg-sets-tile-art .db-grad-art")).not.toBeNull();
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
