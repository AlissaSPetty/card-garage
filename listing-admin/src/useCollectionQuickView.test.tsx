import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCollectionQuickView } from "./useCollectionQuickView";

/**
 * Covers the 2026-07-24 restructure — `mostCollectedSets` (top-4 ranking, was a
 * single `mostCollectedSet`) — and the 2026-07-25 desktop restore, which made
 * the "Recently added" feed and its two queries opt-in via
 * `options.includeRecentlyAdded` (desktop build only).
 *
 * The composed hooks (collection quantities, valuation, history, alerts) are
 * mocked — they have their own tests. Only this hook's own supabase queries
 * run against a mocked client.
 */

const state = vi.hoisted(() => ({
  quantities: {} as Record<string, number>,
  graded: {} as Record<string, number>,
  history: [] as unknown[],
  alerts: [] as unknown[],
  lines: [] as unknown[],
}));

vi.mock("./useCollection", () => ({
  useCollectionQuantities: () => ({ data: state.quantities, isLoading: false }),
}));
vi.mock("./useGradedCollection", () => ({
  useGradedCollectionQuantities: () => ({ data: state.graded, isLoading: false }),
}));
vi.mock("./usePortfolioValuation", () => ({
  usePortfolioValuation: () => ({
    lines: state.lines,
    totals: {
      totalValueCents: 500_00,
      singlesValueCents: 400_00,
      sealedValueCents: 100_00,
      gradedValueCents: 0,
      unrealizedPnlCents: null,
    },
    isLoading: false,
  }),
}));
vi.mock("./usePortfolioHistory", () => ({
  usePortfolioHistory: () => ({ data: state.history }),
}));
vi.mock("./useAlerts", () => ({
  useUserAlerts: () => ({ data: state.alerts }),
}));

const mockFrom = vi.fn();
vi.mock("./supabaseClient", () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

/** PostgREST-style builder: every method chains, awaiting resolves the result. */
function chain(result: { data: unknown; error: { message: string } | null }) {
  const settled = Promise.resolve(result);
  const proxy: unknown = new Proxy(settled, {
    get(target, prop) {
      if (prop === "then" || prop === "catch" || prop === "finally") {
        return (target as never as Record<string, () => void>)[prop as string]!.bind(target);
      }
      return () => proxy;
    },
  });
  return proxy;
}

type OwnedRow = {
  id: string;
  card_set: string | null;
  card_number: string | null;
  rarity?: string | null;
};

function ownedRow(id: string, cardSet: string | null, over: Partial<OwnedRow> = {}): OwnedRow {
  return {
    id,
    name: `Card ${id}`,
    image_url: null,
    card_number: "1",
    card_set: cardSet,
    series: null,
    rarity: null,
    tcgplayer_price_cents: 1_000,
    tcgplayer_card_max_abs_price_delta_cents: null,
    tcgplayer_card_price_delta_sign: null,
    ...over,
  } as OwnedRow;
}

type CatalogRow = {
  id: string;
  card_set: string;
  card_number: string | null;
  rarity: string | null;
  name: string;
};

/**
 * One NUMBERED single per card in a set — the hook counts checklist rows to
 * get the set total (setChecklistRows, catalogKind.ts).
 */
function setTotalRows(totals: Record<string, number>): CatalogRow[] {
  const rows: CatalogRow[] = [];
  for (const [setName, n] of Object.entries(totals)) {
    for (let i = 0; i < n; i += 1) {
      rows.push({ id: `${setName}-${i}`, card_set: setName, card_number: String(i + 1), rarity: "Common", name: `Card ${i}` });
    }
  }
  return rows;
}

function mockTables(tables: Record<string, unknown[]>) {
  mockFrom.mockImplementation((table: string) =>
    chain({ data: tables[table] ?? [], error: null }),
  );
}

function makeHarness() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

beforeEach(() => {
  mockFrom.mockReset();
  state.quantities = {};
  state.graded = {};
  state.history = [];
  state.alerts = [];
  state.lines = [];
});

/** Owns: A×3, B×2, C×1, D×1, E×1, F×1. F has no catalog total. */
function seedSinglesCollection() {
  const owned = [
    ownedRow("a1", "Base Set"),
    ownedRow("a2", "Base Set"),
    ownedRow("a3", "Base Set"),
    ownedRow("b1", "Jungle"),
    ownedRow("b2", "Jungle"),
    ownedRow("c1", "Fossil"),
    ownedRow("d1", "Team Rocket"),
    ownedRow("e1", "Gym Heroes"),
    ownedRow("f1", "Unknown Set"),
  ];
  state.quantities = Object.fromEntries(owned.map((r) => [`${r.id}::Normal`, 1]));
  mockTables({
    pokemon_card_images_with_market_activity: owned,
    // "Unknown Set" deliberately absent → total 0.
    pokemon_card_images: setTotalRows({
      "Base Set": 3,
      Jungle: 4,
      Fossil: 2,
      "Team Rocket": 10,
      "Gym Heroes": 20,
    }),
    user_collection_card_lots: [],
  });
}

describe("useCollectionQuickView mostCollectedSets", () => {
  it("ranks sets by owned unique cards and keeps the top 4", async () => {
    seedSinglesCollection();
    const { wrapper } = makeHarness();
    const { result } = renderHook(() => useCollectionQuickView("user-1", "singles"), { wrapper });

    await waitFor(() => expect(result.current.stats.mostCollectedSets).toHaveLength(4));
    expect(result.current.stats.mostCollectedSets).toEqual([
      { name: "Base Set", owned: 3, total: 3, pct: 100 },
      { name: "Jungle", owned: 2, total: 4, pct: 50 },
      { name: "Fossil", owned: 1, total: 2, pct: 50 },
      { name: "Team Rocket", owned: 1, total: 10, pct: 10 },
    ]);
  });

  it("excludes sets with no known catalog total but still counts them as tracked", async () => {
    seedSinglesCollection();
    const { wrapper } = makeHarness();
    const { result } = renderHook(() => useCollectionQuickView("user-1", "singles"), { wrapper });

    await waitFor(() => expect(result.current.stats.groupsTotal).toBe(6));
    // "Unknown Set" is owned (6 sets tracked) but unrankable (no total).
    expect(result.current.stats.mostCollectedSets.map((s) => s.name)).not.toContain("Unknown Set");
    // Base Set is owned 3-of-3 → the one complete set.
    expect(result.current.stats.groupsComplete).toBe(1);
    expect(result.current.stats.groupsInProgress).toBe(5);
  });

  it("rounds the completion percent", async () => {
    state.quantities = { "x1::Normal": 1 };
    mockTables({
      pokemon_card_images_with_market_activity: [ownedRow("x1", "Base Set")],
      pokemon_card_images: setTotalRows({ "Base Set": 3 }),
      user_collection_card_lots: [],
    });
    const { wrapper } = makeHarness();
    const { result } = renderHook(() => useCollectionQuickView("user-1", "singles"), { wrapper });

    // 1/3 = 33.33% → 33
    await waitFor(() => expect(result.current.stats.mostCollectedSets).toHaveLength(1));
    expect(result.current.stats.mostCollectedSets[0]!.pct).toBe(33);
  });

  it("counts distinct cards, not units, when a card is owned in several finishes", async () => {
    state.quantities = { "a1::Normal": 2, "a1::Holo": 3, "a2::Normal": 1 };
    mockTables({
      pokemon_card_images_with_market_activity: [ownedRow("a1", "Base Set"), ownedRow("a2", "Base Set")],
      pokemon_card_images: setTotalRows({ "Base Set": 10 }),
      user_collection_card_lots: [],
    });
    const { wrapper } = makeHarness();
    const { result } = renderHook(() => useCollectionQuickView("user-1", "singles"), { wrapper });

    await waitFor(() => expect(result.current.stats.mostCollectedSets).toHaveLength(1));
    expect(result.current.stats.mostCollectedSets[0]).toEqual({
      name: "Base Set",
      owned: 2,
      total: 10,
      pct: 20,
    });
    // Unit totals still count every copy.
    expect(result.current.stats.cardsTotal).toBe(6);
  });

  it("checklists an all-unnumbered set by its singles, ignoring sealed + code rows", async () => {
    const unnumbered = (id: string, over: Partial<CatalogRow> = {}): CatalogRow => ({
      id, card_set: "My First Battle", card_number: null, rarity: "Promo", name: `Card ${id}`, ...over,
    });
    state.quantities = { "m1::Normal": 1, "m2::Normal": 1 };
    mockTables({
      pokemon_card_images_with_market_activity: [
        ownedRow("m1", "My First Battle", { card_number: null, rarity: "Promo" }),
        ownedRow("m2", "My First Battle", { card_number: "", rarity: "Promo" }),
      ],
      pokemon_card_images: [
        unnumbered("m1"),
        unnumbered("m2", { card_number: "" }),
        unnumbered("m3"),
        unnumbered("m4"),
        // Sealed (no rarity) and a code card never count.
        unnumbered("box", { rarity: null, name: "My First Battle Box" }),
        unnumbered("code", { rarity: "Code Card", name: "Code Card" }),
      ],
      user_collection_card_lots: [],
    });
    const { wrapper } = makeHarness();
    const { result } = renderHook(() => useCollectionQuickView("user-1", "singles"), { wrapper });

    await waitFor(() => expect(result.current.stats.mostCollectedSets).toHaveLength(1));
    expect(result.current.stats.mostCollectedSets[0]).toEqual({
      name: "My First Battle",
      owned: 2,
      total: 4,
      pct: 50,
    });
  });

  it("keeps a numbered set's N and numerator numbered-only despite unnumbered energies", async () => {
    state.quantities = { "n1::Normal": 1, "e1::Normal": 1 };
    const energies: CatalogRow[] = Array.from({ length: 9 }, (_, i) => ({
      id: `e${i + 1}`, card_set: "Brilliant Stars", card_number: null, rarity: "Common", name: "Grass Energy",
    }));
    mockTables({
      pokemon_card_images_with_market_activity: [
        ownedRow("n1", "Brilliant Stars", { card_number: "001/172", rarity: "Common" }),
        ownedRow("e1", "Brilliant Stars", { card_number: null, rarity: "Common" }),
      ],
      pokemon_card_images: [...setTotalRows({ "Brilliant Stars": 4 }).map((r, i) => (i === 0 ? { ...r, id: "n1" } : r)), ...energies],
      user_collection_card_lots: [],
    });
    const { wrapper } = makeHarness();
    const { result } = renderHook(() => useCollectionQuickView("user-1", "singles"), { wrapper });

    await waitFor(() => expect(result.current.stats.mostCollectedSets).toHaveLength(1));
    expect(result.current.stats.mostCollectedSets[0]).toEqual({
      name: "Brilliant Stars",
      owned: 1,
      total: 4,
      pct: 25,
    });
  });

  it("stays empty in sealed mode", async () => {
    state.quantities = { "s1::Normal": 1 };
    mockTables({
      // Sealed products are rows with no card_number.
      pokemon_card_images_with_market_activity: [
        ownedRow("s1", "Scarlet & Violet", { card_number: null }),
      ],
      pokemon_sealed_products_browse: [{ id: "s1", category: "Booster Box" }],
      user_collection_card_lots: [],
    });
    const { wrapper } = makeHarness();
    const { result } = renderHook(() => useCollectionQuickView("user-1", "sealed"), { wrapper });

    await waitFor(() => expect(result.current.stats.groupsTotal).toBe(1));
    expect(result.current.stats.mostCollectedSets).toEqual([]);
    expect(result.current.stats.rarity).toEqual([]);
    expect(result.current.stats.groupsComplete).toBeNull();
    expect(result.current.stats.cardsRaw).toBeNull();
  });
});

// The desktop column slices this to 3 and the mobile "Top" tab renders all of
// it, so the hook's own ceiling is what keeps the two in range of each other.
describe("useCollectionQuickView mostValuable", () => {
  it("returns at most 6 mode-scoped lines, valuation order preserved", async () => {
    state.quantities = { "a1::Normal": 1 };
    state.lines = Array.from({ length: 9 }, (_, i) => ({
      cardId: `c${i}`,
      cardType: "raw",
      name: `Card ${i}`,
      imageUrl: null,
      cardSet: "Base Set",
      cardNumber: `${i}`,
      gradingCompany: null,
      grade: null,
      unitValueCents: 1_000 - i,
      isSealed: i === 8, // one sealed line, filtered out in singles mode
    }));
    mockTables({
      pokemon_card_images_with_market_activity: [ownedRow("a1", "Base Set")],
      pokemon_card_images: setTotalRows({ "Base Set": 10 }),
      user_collection_card_lots: [],
    });
    const { wrapper } = makeHarness();
    const { result } = renderHook(() => useCollectionQuickView("user-1", "singles"), { wrapper });

    await waitFor(() => expect(result.current.mostValuable).toHaveLength(6));
    expect(result.current.mostValuable.map((c) => c.name)).toEqual([
      "Card 0", "Card 1", "Card 2", "Card 3", "Card 4", "Card 5",
    ]);
  });
});

// "Recently added" is a desktop-only section since 2026-07-25, so its two
// queries are opt-in — the mobile build must not pay for them.
describe("useCollectionQuickView recently-added opt-in", () => {
  it("stays empty and fetches nothing by default", async () => {
    seedSinglesCollection();
    const { queryClient, wrapper } = makeHarness();
    const { result } = renderHook(() => useCollectionQuickView("user-1", "singles"), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.recentlyAdded).toEqual([]);

    const fetched = queryClient
      .getQueryCache()
      .getAll()
      .filter((q) => q.state.fetchStatus !== "idle" || q.state.data !== undefined)
      .map((q) => String(q.queryKey[0]));
    expect(fetched).not.toContain("quick-view-recent-lots");
    expect(fetched).not.toContain("quick-view-recent-cards");
    // The queries the widget always needs are intact.
    expect(fetched).toContain("quick-view-owned-cards");
    expect(fetched).toContain("quick-view-set-totals");
    expect(fetched).toContain("quick-view-added-per-month-rows");
  });

  it("returns the newest distinct cards when opted in", async () => {
    seedSinglesCollection();
    mockTables({
      pokemon_card_images_with_market_activity: [ownedRow("a1", "Base Set"), ownedRow("a2", "Base Set")],
      user_collection_card_lots: [
        { pokemon_card_image_id: "a1", quantity: 1, acquired_at: "2026-07-20T00:00:00Z", grading_company: null, grade: null },
        // Same card again — deduped to one chip.
        { pokemon_card_image_id: "a1", quantity: 2, acquired_at: "2026-07-19T00:00:00Z", grading_company: null, grade: null },
        { pokemon_card_image_id: "a2", quantity: 1, acquired_at: "2026-07-18T00:00:00Z", grading_company: "PSA", grade: "10" },
      ],
      pokemon_card_images: [
        { id: "a1", name: "Charizard", image_url: null, card_number: "4", card_set: "Base Set" },
        { id: "a2", name: "Blastoise", image_url: null, card_number: "2", card_set: "Base Set" },
      ],
    });
    const { wrapper } = makeHarness();
    const { result } = renderHook(
      () => useCollectionQuickView("user-1", "singles", { includeRecentlyAdded: true }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.recentlyAdded).toHaveLength(2));
    expect(result.current.recentlyAdded.map((c) => c.name)).toEqual(["Charizard", "Blastoise"]);
    // Graded lots label with the grade rather than the set/number.
    expect(result.current.recentlyAdded[1]!.setLabel).toBe("PSA 10");
    expect(result.current.recentlyAdded[1]!.isGraded).toBe(true);
  });

  it("keeps only the 3 newest distinct cards", async () => {
    seedSinglesCollection();
    mockTables({
      pokemon_card_images_with_market_activity: [ownedRow("a1", "Base Set")],
      user_collection_card_lots: ["a1", "a2", "a3", "a4"].map((id, i) => ({
        pokemon_card_image_id: id,
        quantity: 1,
        // Already newest-first, as the query's order() returns them.
        acquired_at: `2026-07-2${4 - i}T00:00:00Z`,
        grading_company: null,
        grade: null,
      })),
      pokemon_card_images: ["a1", "a2", "a3", "a4"].map((id) => ({
        id,
        name: `Card ${id}`,
        image_url: null,
        card_number: "1",
        card_set: "Base Set",
      })),
    });
    const { wrapper } = makeHarness();
    const { result } = renderHook(
      () => useCollectionQuickView("user-1", "singles", { includeRecentlyAdded: true }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.recentlyAdded).toHaveLength(3));
    expect(result.current.recentlyAdded.map((c) => c.name)).toEqual([
      "Card a1", "Card a2", "Card a3",
    ]);
  });

  // Sealed products are rows with no card_number. Without this filter the
  // sealed-mode chip strip would show singles (and vice versa).
  it("scopes the feed to the active catalog mode", async () => {
    state.quantities = { "s1::Normal": 1 };
    const lots = [
      { pokemon_card_image_id: "s1", quantity: 1, acquired_at: "2026-07-24T00:00:00Z", grading_company: null, grade: null },
      { pokemon_card_image_id: "a1", quantity: 1, acquired_at: "2026-07-23T00:00:00Z", grading_company: null, grade: null },
    ];
    const lotCards = [
      { id: "s1", name: "SV Booster Box", image_url: null, card_number: null, card_set: "Scarlet & Violet" },
      { id: "a1", name: "Charizard", image_url: null, card_number: "4", card_set: "Base Set" },
    ];
    mockTables({
      pokemon_card_images_with_market_activity: [
        ownedRow("s1", "Scarlet & Violet", { card_number: null }),
      ],
      pokemon_sealed_products_browse: [{ id: "s1", category: "Booster Box" }],
      user_collection_card_lots: lots,
      pokemon_card_images: lotCards,
    });
    const { wrapper } = makeHarness();
    const sealed = renderHook(
      () => useCollectionQuickView("user-1", "sealed", { includeRecentlyAdded: true }),
      { wrapper },
    );

    await waitFor(() => expect(sealed.result.current.recentlyAdded).toHaveLength(1));
    expect(sealed.result.current.recentlyAdded[0]!.name).toBe("SV Booster Box");

    // The same lots in singles mode yield the other card, not both.
    const singles = renderHook(
      () => useCollectionQuickView("user-1", "singles", { includeRecentlyAdded: true }),
      { wrapper },
    );
    await waitFor(() => expect(singles.result.current.recentlyAdded).toHaveLength(1));
    expect(singles.result.current.recentlyAdded[0]!.name).toBe("Charizard");
  });
});
