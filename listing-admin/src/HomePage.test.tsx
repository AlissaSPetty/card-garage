import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import HomePage from "./HomePage";
import type { Domain } from "./domainScope";

// Domain is driven from the header switch; control it per test.
let domain: Domain = "cards";
vi.mock("./domainScope", () => ({
  useDomain: () => [domain, vi.fn()],
}));

// Chrome / heavy children are stubbed — the smoke test exercises HomePage's own
// composition (which sections render, and the domain-conditional Top24 vs
// sealed block), not those components' internals.
vi.mock("./Top24Carousel", () => ({
  default: () => <div>top24-stub</div>,
}));
vi.mock("./CollectionQuickViewWidget", () => ({
  default: () => <div>collection-widget-stub</div>,
}));
vi.mock("./DealCard", () => ({
  default: () => <li>deal-card-stub</li>,
}));
vi.mock("./CardImage", () => ({
  default: ({ imageUrl, alt }: { imageUrl?: string | null; alt?: string }) => (
    <div data-testid="card-image" data-img={imageUrl ?? ""} data-alt={alt ?? ""}>
      card-image
    </div>
  ),
}));

// TCGdex set images. Absence is the normal case (68 of ~217 sets carry none),
// so the default is an empty map and each test opts in.
let setImages = new Map<string, { logoUrl?: string; symbolUrl?: string }>();
// Whether the logo lookup has resolved. When false the query still reports
// `data: undefined` (in flight) — the state that must NOT flash the card art.
let setImagesResolved = true;
vi.mock("./useSetImages", () => ({
  useSetImages: () => setImages,
  useSetImagesQuery: () => ({ data: setImagesResolved ? setImages : undefined }),
  EMPTY_SET_IMAGES: new Map(),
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

let dealsResult: { data: unknown[]; isPending: boolean; error: unknown } = {
  data: [],
  isPending: false,
  error: null,
};
vi.mock("./useDealFinder", () => ({
  DEFAULT_DEAL_FILTERS: {},
  useDealFinder: () => dealsResult,
}));

const fetchSealed = vi.fn();
vi.mock("./pokemonDashboardGridFetch", () => ({
  fetchSealedDashboardGrid: (...a: unknown[]) => fetchSealed(...a),
}));

// Representative (highest-value) card art URL. Real so tests can tell whether
// the hero flashed it before the logo resolved.
let cardImageUrl: string | null = null;

const rpcMock = vi.fn();
function makeBuilder(result: unknown) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "or", "not", "neq", "order", "limit", "in", "gt", "lte"]) {
    b[m] = vi.fn(() => b);
  }
  // maybeSingle() resolves with the first element (or null) wrapped in {data, error}
  b["maybeSingle"] = vi.fn(() => {
    const rows = Array.isArray((result as { data?: unknown }).data)
      ? ((result as { data: unknown[] }).data[0] ?? null)
      : null;
    return Promise.resolve({ data: rows, error: null });
  });
  (b as { then: unknown }).then = (res: (v: unknown) => unknown) =>
    Promise.resolve(result).then(res);
  return b;
}
vi.mock("./supabaseClient", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpcMock(...a),
    from: (table: string) =>
      table === "pokemon_series_group"
        ? makeBuilder({ data: [{ group_display_name: "Mega Evolution" }], error: null })
        : table === "pokemon_sealed_products_browse"
        ? makeBuilder({
            data: [
              { id: "s1", name: "Booster Box", image_url: null, card_set: "Test Set", set_release_date: "2026-08-01", tcgplayer_price_cents: 12000, category: "Booster Box" },
            ],
            error: null,
          })
        : makeBuilder({
            data: [
              { id: "c1", name: "Rep Card", image_url: cardImageUrl, set_release_date: "2026-09-01" },
            ],
            error: null,
          }),
  },
}));

beforeEach(() => {
  domain = "cards";
  setImages = new Map();
  setImagesResolved = true;
  cardImageUrl = null;
  dealsResult = { data: [], isPending: false, error: null };
  rpcMock.mockReset();
  rpcMock.mockImplementation((fn: string) => {
    if (fn === "list_distinct_pokemon_card_sets_for_series_group") {
      return Promise.resolve({
        data: [
          { card_set: "ME04: Test Set" },
          { card_set: "ME03: Prior Set" },
          { card_set: "ME02: Earlier Set" },
          { card_set: "ME01: First Set" },
        ],
        error: null,
      });
    }
    return Promise.resolve({
      data: [{ series_group: "me", card_set: "ME04: Test Set" }],
      error: null,
    });
  });
  fetchSealed.mockReset();
  fetchSealed.mockResolvedValue({
    rows: [
      {
        id: "s1",
        name: "Booster Box",
        image_url: null,
        card_set: "Test Set",
        series: "ME",
        set_release_date: "2026-08-01",
        tcgplayer_price_cents: 12000,
      },
    ],
    total: 1,
  });
});

function harness(session: Session | null): ReactElement {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <HomePage session={session} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("HomePage", () => {
  it("renders the page H1 and every section heading (cards domain)", async () => {
    render(harness(null));
    expect(screen.getByRole("heading", { level: 1, name: "Today on Card Garage" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Latest release" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Discover" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Partner offers" })).toBeInTheDocument();
    // Partner-offers sponsored disclosure is present near the heading.
    expect(screen.getByText(/Sponsored · affiliate links/)).toBeInTheDocument();
  });

  it("shows the Top 24 carousel in the cards domain, not the sealed block", async () => {
    render(harness(null));
    expect(screen.getByText("top24-stub")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Notable sealed products" })).toBeNull();
  });

  it("resolves the latest-release feature to the real newest set", async () => {
    render(harness(null));
    // The hero carries no title copy — the CTA link (encoding the raw
    // "ME04: Test Set" card_set) is what proves the right set resolved.
    await waitFor(() => {
      const link = screen.getByRole("link", { name: "Browse Set" });
      expect(link.getAttribute("href")).toContain(encodeURIComponent("ME04: Test Set"));
    });
  });

  it("does not flash the highest-value card art before the set logo loads (issue #90)", async () => {
    // Card data resolves first with real art; the logo lookup is still in flight.
    cardImageUrl = "https://cdn.example/rep-card.png";
    setImagesResolved = false;
    render(harness(null));
    // Wait for the feature to resolve (the hero art link appears).
    const heroLink = await screen.findByRole("link", { name: "Browse Test Set" });
    const heroImg = within(heroLink).getByTestId("card-image");
    // While the logo is still loading the hero shows a neutral placeholder,
    // never the representative card art.
    expect(heroImg.getAttribute("data-img")).toBe("");
    expect(heroImg.getAttribute("data-img")).not.toBe(cardImageUrl);
  });

  it("shows the set logo in the hero once the lookup resolves", async () => {
    cardImageUrl = "https://cdn.example/rep-card.png";
    setImages = new Map([["ME04: Test Set", { logoUrl: "https://cdn.example/set-logo.png" }]]);
    setImagesResolved = true;
    render(harness(null));
    const heroLink = await screen.findByRole("link", { name: "Browse Test Set" });
    const heroImg = within(heroLink).getByTestId("card-image");
    expect(heroImg.getAttribute("data-img")).toBe("https://cdn.example/set-logo.png");
  });

  it("falls back to card art once the logo lookup resolves with no logo", async () => {
    cardImageUrl = "https://cdn.example/rep-card.png";
    setImages = new Map(); // set has no image row
    setImagesResolved = true;
    render(harness(null));
    const heroLink = await screen.findByRole("link", { name: "Browse Test Set" });
    const heroImg = within(heroLink).getByTestId("card-image");
    expect(heroImg.getAttribute("data-img")).toBe("https://cdn.example/rep-card.png");
  });

  it("shows the sealed highlights block (not Top 24) in the sealed domain", async () => {
    domain = "sealed";
    render(harness(null));
    expect(screen.getByRole("heading", { name: "Notable sealed products" })).toBeInTheDocument();
    expect(screen.queryByText("top24-stub")).toBeNull();
    await waitFor(() => {
      expect(screen.getByText("Booster Box")).toBeInTheDocument();
    });
  });

  it("renders partner-offer deal cards when the finder returns deals", async () => {
    dealsResult = {
      data: [
        { pokemon_card_image_id: "c1", card_type: "Normal", bin_updated_at: new Date().toISOString() },
        { pokemon_card_image_id: "c2", card_type: "Holo", bin_updated_at: new Date().toISOString() },
      ],
      isPending: false,
      error: null,
    };
    render(harness(null));
    expect(screen.getAllByText("deal-card-stub")).toHaveLength(2);
  });

  it("shows an honest empty note when there are no offers", async () => {
    render(harness(null));
    expect(screen.getByText(/No active listings under comp right now/)).toBeInTheDocument();
  });
});
