import type { ReactElement } from "react";
import type { Session } from "@supabase/supabase-js";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BoxesPage from "./BoxesPage";
import CatalogPage from "./CatalogPage";
import SetCompletionPage from "./SetCompletionPage";
import { SetSearch } from "./SetSearch";
import SetsDirectoryPage from "./SetsDirectoryPage";

const h = vi.hoisted(() => ({
  ids: [] as string[],
  ownedError: false,
  bySet: new Map<string, unknown>(),
  totals: {} as Record<string, unknown>,
  failed: new Set<string>(),
  asked: [] as string[],
  logos: new Map<string, { logoUrl?: string }>(),
  cards: { data: [] as unknown[] | undefined, isPending: false, isError: false, refetch: vi.fn() },
  boxes: [] as unknown[],
  sets: [] as unknown[],
  grid: vi.fn(),
  sealed: vi.fn(),
}));

vi.mock("./supabaseClient", () => ({ supabase: {} }));
vi.mock("./useCatalogRefresh", () => ({ useCatalogRefresh: () => {} }));
vi.mock("./useSetImages", () => ({
  useSetImages: () => new Map(),
  useSetImagesQuery: () => ({ data: h.logos, isError: false }),
}));
vi.mock("./setTotals", () => ({
  useSetTotals: (names: string[]) => {
    h.asked = names;
    const data = Object.fromEntries(names.flatMap((n) => (h.totals[n] ? [[n, h.totals[n]]] : [])));
    const done = Object.keys(data).length + names.filter((n) => h.failed.has(n)).length;
    return { data, failed: h.failed, done, isPending: done < names.length };
  },
}));
vi.mock("./cardRarities", () => ({ useCardRarities: () => ({ data: { options: [{ rarity: "Rare", cardCount: 1 }] } }) }));
vi.mock("./useOwnedStepper", () => ({ useOwnedStepper: () => () => undefined }));
vi.mock("./useTileSold", () => ({ useTileSold: () => () => null }));
vi.mock("./useSetsDirectory", () => ({
  useSetsDirectory: () => ({
    sets: h.sets,
    groups: [
      { groupKey: "me", displayName: "Mega Evolution", tier: "main", seriesValues: ["ME", "ME Promos"] },
      { groupKey: "sv", displayName: "Scarlet & Violet", tier: "main", seriesValues: ["SV"] },
    ],
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("./useSetData", () => ({
  listKey: (name: string) => [name],
  useNewestSetName: () => ({ data: "ME05: New" }),
  useOwnedIds: () => ({ ids: h.ids, isPending: false, isError: h.ownedError, refetch: vi.fn() }),
  useOwnedBySet: () => ({ bySet: h.bySet }),
  useSetCards: () => h.cards,
  useSetBoxes: () => ({ data: h.boxes, isPending: false, isError: false }),
}));
vi.mock("./pokemonDashboardGridFetch", async (orig) => ({
  ...(await orig<typeof import("./pokemonDashboardGridFetch")>()),
  fetchPokemonDashboardGrid: h.grid,
  fetchSealedDashboardGrid: h.sealed,
}));

let onScreen: (name: string) => boolean;
class FakeObserver {
  constructor(private report: (entries: { isIntersecting: boolean; target: Element }[]) => void) {}
  observe(el: HTMLElement) {
    if (onScreen(el.dataset.set!)) queueMicrotask(() => act(() => this.report([{ isIntersecting: true, target: el }])));
  }
  unobserve() {}
}
const total = (count: number, valueCents: number | null) => ({ total: count, numberedOnly: true, valueCents });
const setNames = () => screen.getAllByRole("listitem").map((li) => li.dataset.set);

const session = { user: { id: "u" } } as Session;
const card = (id: string, card_number: string, cents: number | null, rarity = "Rare") => ({
  id, name: id, image_url: null, card_set: "ME05: New", card_number, rarity,
  tcgplayer_price_cents: cents, tcgplayer_prices_by_finish: null, set_release_date: "2020-01-01",
  tcgplayer_card_max_abs_price_delta_cents: null, tcgplayer_card_price_delta_sign: null,
});
const set = (cardSet: string, over = {}) => ({
  cardSet, kind: "main", seriesKey: "me", seriesName: "Mega Evolution", releaseDate: "2025-01-01", hasCards: true, ...over,
});

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search + l.hash}</output>;
}
const where = () => screen.getByTestId("where").textContent;
function show(path: string, page: ReactElement) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={path.split("?")[0]} element={page} />
          <Route path="*" element={null} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const cardNames = () => screen.getAllByRole("link").map((l) => l.textContent).filter((t) => /^(Ash|Bea|Cyn)$/.test(t ?? ""));

beforeEach(() => {
  h.ids = [];
  h.ownedError = false;
  h.bySet = new Map();
  h.totals = {};
  h.failed = new Set();
  h.logos = new Map();
  onScreen = () => true;
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  Object.assign(h.cards, {
    data: [card("Ash", "1/2", 500), card("Bea", "2/2", 1500), card("Cyn", "3/2", null, "Ultra Rare")],
    isPending: false,
    isError: false,
  });
  h.boxes = [];
  h.sets = [set("ME05: New", { releaseDate: "2026-01-01" }), set("ME04: Older"), set("SV01: First", { seriesKey: "sv", seriesName: "Scarlet & Violet", releaseDate: "2023-03-31" })];
  h.grid.mockReset().mockResolvedValue({ rows: [card("Ash", "1/2", 500)], total: 40 });
  h.sealed.mockReset().mockResolvedValue({ rows: [{ ...card("Box", "", 500), card_number: null }], total: 1 });
});

describe("one set", () => {
  const path = "/set?set=ME05%3A%20New&series=me";

  it("signed out: value of the whole set, no progress", () => {
    show(path, <SetCompletionPage session={null} />);
    expect(screen.getByText("$20")).toBeInTheDocument();
    expect(screen.getByText(/estimated for all 3 cards/)).toBeInTheDocument();
    expect(screen.queryByText(/collected/i)).toBeNull();
    expect(screen.queryByText("By rarity")).toBeNull();
  });

  it("signed in: collected, to go, secrets, sealed and the three tabs", () => {
    h.ids = ["Ash", "Cyn", "box"];
    h.boxes = [{ ...card("box", "", 500), name: "New Booster Box" }];
    show(path, <SetCompletionPage session={session} />);
    expect(screen.getByText("2 of 3 collected")).toBeInTheDocument();
    expect(screen.getByText("1 to go")).toBeInTheDocument();
    expect(screen.getByText("1 of 1 secret cards, 1 sealed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Missing 1" }));
    expect(cardNames()).toEqual(["Bea"]);
    expect(where()).toContain("owned=missing");
  });

  it("sorts, keeps the sort in the URL, and puts unpriced cards last both ways", () => {
    show(path, <SetCompletionPage session={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Price" }));
    expect(cardNames()).toEqual(["Bea", "Ash", "Cyn"]);
    expect(where()).toContain("sort=price_high");
    fireEvent.click(screen.getByRole("button", { name: /^Price/ }));
    expect(cardNames()).toEqual(["Ash", "Bea", "Cyn"]);
  });

  it("finds by name or number without losing which set it is", () => {
    show(path, <SetCompletionPage session={null} />);
    fireEvent.change(screen.getByLabelText("Find in this set"), { target: { value: "2/2" } });
    expect(cardNames()).toEqual(["Bea"]);
    expect(where()).toMatch(/set=ME05%3A\+New&series=me&q=2%2F2/);
    fireEvent.change(screen.getByLabelText("Find in this set"), { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(cardNames()).toHaveLength(3);
  });

  it("says when prices are still settling", () => {
    h.cards.data = [{ ...card("Ash", "1/2", 500), set_release_date: new Date(Date.now() - 864e5 * 10).toISOString().slice(0, 10) }];
    show(path, <SetCompletionPage session={null} />);
    expect(screen.getByText(/Prices are still settling/)).toBeInTheDocument();
  });

  it("shows boxes for a set with no cards yet, and an empty state for an unknown one", () => {
    h.cards.data = [];
    h.boxes = [{ ...card("box", "", 500), name: "New Booster Box" }];
    const { unmount } = show(path, <SetCompletionPage session={null} />);
    expect(screen.getByText("Booster Box")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Cards" })).toBeNull();
    unmount();
    h.boxes = [];
    show(path, <SetCompletionPage session={null} />);
    expect(screen.getByText("Nothing here yet")).toBeInTheDocument();
  });

  it("offers a retry when the cards fail", () => {
    Object.assign(h.cards, { data: undefined, isError: true });
    show(path, <SetCompletionPage session={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(h.cards.refetch).toHaveBeenCalled();
  });
});

describe("sets", () => {
  it.each([
    ["/sets?set=ME05%3A+New&mode=singles&series=me", "/set?set=ME05%3A+New&series=me"],
    ["/sets?set=ME05%3A+New&mode=sealed", "/set?set=ME05%3A+New#boxes"],
    ["/sets?mode=sealed", "/sets/boxes"],
  ])("sends the old link %s to %s", (from, to) => {
    show(from, <SetsDirectoryPage session={null} />);
    expect(where()).toBe(to);
  });

  it("shows value and progress on every past set, 0 when none is owned", async () => {
    h.bySet = new Map([["ME04: Older", { cards: new Set(["a", "b"]), numbered: new Set(["a", "b"]), boxes: new Set(["c"]) }]]);
    h.totals = { "ME04: Older": total(120, 49200), "SV01: First": total(258, 60000) };
    show("/sets", <SetsDirectoryPage session={session} />);
    expect(await screen.findByText("2 of 120 cards, 1 sealed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Older/ })).toHaveAttribute("href", "/set?set=ME04%3A+Older");
    expect(screen.getByText("$492")).toBeInTheDocument();
    expect(screen.getByText("0 of 258 cards")).toBeInTheDocument();
    expect(screen.getByText("$600")).toBeInTheDocument();
  });

  it("signed out: value and size, no progress", async () => {
    h.totals = { "ME04: Older": total(120, 49200) };
    show("/sets", <SetsDirectoryPage session={null} />);
    expect(await screen.findByText("120 cards")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("asks only for the sets near the screen", async () => {
    onScreen = (name) => name === "ME04: Older";
    show("/sets", <SetsDirectoryPage session={null} />);
    await waitFor(() => expect(h.asked).toEqual(["ME04: Older"]));
  });

  it("leaves the value out when it can't be read", async () => {
    h.failed = new Set(["ME04: Older", "SV01: First"]);
    show("/sets", <SetsDirectoryPage session={null} />);
    expect(await screen.findByText("Scarlet & Violet, 2023")).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).toBeInTheDocument(); // the newest set's own line only
  });

  it("sorts by value only once every value is in", () => {
    onScreen = () => false;
    h.totals = { "ME04: Older": total(120, 49200) };
    const page = () => <SetsDirectoryPage session={null} />;
    const { unmount } = show("/sets?sort=price_high", page());
    expect(h.asked).toEqual(["ME04: Older", "SV01: First"]);
    expect(screen.getByText(/Adding up 1 of 2 sets/)).toBeInTheDocument();
    expect(setNames()).toEqual(["ME04: Older", "SV01: First"]);
    unmount();
    h.totals = { ...h.totals, "SV01: First": total(258, 60000) };
    show("/sets?sort=price_high", page());
    expect(screen.queryByText(/Adding up/)).toBeNull();
    expect(setNames()).toEqual(["SV01: First", "ME04: Older"]);
  });

  it("gives every row a tile, with the name when a set has no logo", () => {
    h.logos = new Map([["ME04: Older", { logoUrl: "logo.png" }]]);
    const { container } = show("/sets", <SetsDirectoryPage session={null} />);
    expect(container.querySelectorAll(".hs-set-tile")).toHaveLength(2);
    expect(container.querySelector(".hs-set-tile .cx-logo-name")).toHaveTextContent("First");
  });

  it("puts a set that is not out yet under Coming up only", () => {
    const soon = new Date(Date.now() + 864e5 * 40).toISOString().slice(0, 10);
    h.sets = [set("ME09: Next", { releaseDate: soon, hasCards: false }), ...h.sets];
    show("/sets", <SetsDirectoryPage session={null} />);
    expect(screen.getAllByText("Next")).toHaveLength(1);
    expect(screen.getByText(/40 days to go/)).toBeInTheDocument();
  });

  it("finds a set of any kind and filters by series", () => {
    h.sets = [...h.sets, set("McDonald's Promos 2024", { kind: "promos", seriesKey: "mc" })];
    show("/sets", <SetsDirectoryPage session={null} />);
    fireEvent.change(screen.getByLabelText("Series"), { target: { value: "sv" } });
    expect(screen.queryByRole("link", { name: /Older/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Series"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Find a set"), { target: { value: "mcdon" } });
    expect(screen.getByRole("link", { name: /McDonald/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Older/ })).toBeNull();
  });
});

describe("every card", () => {
  it("opens newest first with nothing hidden, and shows more", async () => {
    show("/catalog", <CatalogPage session={null} />);
    expect(await screen.findByText("Ash")).toBeInTheDocument();
    expect(h.grid.mock.calls[0][0]).toMatchObject({ page: 1, hotIds: [], filters: { sort: "release_new", owned: "all" } });
    h.grid.mockResolvedValueOnce({ rows: [card("Bea", "2/2", 100)], total: 40 });
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Bea")).toBeInTheDocument();
    expect(h.grid.mock.calls[1][0]).toMatchObject({ page: 2 });
  });

  it("reads filters from the URL and turns a series into its raw names", async () => {
    h.ids = ["Ash"];
    show("/catalog?series=me&rarity=Rare&number=4&trend=up&owned=missing&sort=move_high", <CatalogPage session={session} />);
    await waitFor(() => expect(h.grid).toHaveBeenCalled());
    expect(h.grid.mock.calls[0][0]).toMatchObject({
      seriesValues: ["ME", "ME Promos"],
      trend: "up",
      ownedCardIds: ["Ash"],
      filters: { rarityValues: ["Rare"], card_number: "4", owned: "not_owned", sort: "move_high" },
    });
  });

  // What the grid sends back when every row on the page is owned (more than ID_CHUNK ids).
  const ownedPage = { rows: [], total: 9000, fetched: 30 };

  it("reads past pages of owned cards by itself until something is missing", async () => {
    h.grid.mockReset();
    h.grid.mockResolvedValueOnce(ownedPage).mockResolvedValueOnce(ownedPage);
    h.grid.mockResolvedValue({ rows: [card("Bea", "2/2", 100)], total: 9000, fetched: 30 });
    show("/catalog?owned=missing", <CatalogPage session={session} />);
    expect(await screen.findByText("Bea")).toBeInTheDocument();
    expect(h.grid.mock.calls.map((c) => c[0].page)).toEqual([1, 2, 3]);
    expect(screen.getByRole("button", { name: "Show more" })).toBeInTheDocument();
    expect(screen.queryByText(/of 9000/)).toBeNull();
  });

  it("stops after a few owned pages and asks, without saying nothing matches", async () => {
    h.grid.mockReset();
    h.grid.mockResolvedValue(ownedPage);
    show("/catalog?owned=missing", <CatalogPage session={session} />);
    expect(await screen.findByText(/You have all the cards we’ve checked so far/)).toBeInTheDocument();
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(h.grid).toHaveBeenCalledTimes(5);
    expect(screen.queryByText("No cards match")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(h.grid).toHaveBeenCalledTimes(10));
  });

  it("ends on a short page, and says you have them all", async () => {
    h.grid.mockReset();
    h.grid.mockResolvedValue({ rows: [], total: 9000, fetched: 12 });
    show("/catalog?owned=missing", <CatalogPage session={session} />);
    expect(await screen.findByText("You have them all")).toBeInTheDocument();
    expect(h.grid).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it.each([
    ["/catalog", <CatalogPage session={session} />, h.grid],
    ["/sets/boxes", <BoxesPage session={session} />, h.sealed],
  ])("%s shows no Have or Missing list when the collection didn’t load", async (path, page, fetcher) => {
    h.ownedError = true;
    fetcher.mockClear();
    const { unmount } = show(`${path}?owned=missing`, page);
    expect(screen.getByRole("alert")).toHaveTextContent("We can’t show what you’ve collected");
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.queryByText(/match/)).toBeNull();
    unmount();
    show(path, page);
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
  });

  it("ignores Have and Missing for visitors", async () => {
    show("/catalog?owned=have", <CatalogPage session={null} />);
    await waitFor(() => expect(h.grid).toHaveBeenCalled());
    expect(h.grid.mock.calls[0][0].filters.owned).toBe("all");
  });

  it("shows an error with a retry, and an empty state that clears filters", async () => {
    h.grid.mockRejectedValueOnce(new Error("x"));
    const { unmount } = show("/catalog", <CatalogPage session={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Ash")).toBeInTheDocument();
    unmount();
    h.grid.mockResolvedValueOnce({ rows: [], total: 0 });
    show("/catalog?rarity=Rare", <CatalogPage session={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "Clear filters" }));
    expect(where()).toBe("/catalog");
  });
});

describe("boxes", () => {
  it("opens newest first and filters by kind and set", async () => {
    show("/sets/boxes?set=ME05%3A+New", <BoxesPage session={null} />);
    expect(await screen.findByText("Box")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Trainer boxes" }));
    await waitFor(() => expect(h.sealed).toHaveBeenCalledTimes(2));
    expect(h.sealed.mock.calls[1][0].filters).toMatchObject({
      category: "elite_trainer_box",
      card_set: "ME05: New",
      sort: "release_new",
    });
    expect(where()).toBe("/sets/boxes?set=ME05%3A+New&type=elite_trainer_box");
  });
});

describe("SetSearch", () => {
  const props = { label: "Find", placeholder: "", onChange: () => {} };

  it("keeps every letter while the URL is behind, and follows the URL when it changes elsewhere", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SetSearch {...props} onChange={onChange} value="" />);
    const box = screen.getByLabelText("Find");
    fireEvent.change(box, { target: { value: "m" } });
    fireEvent.change(box, { target: { value: "me" } });
    expect(box).toHaveValue("me");
    expect(onChange).toHaveBeenLastCalledWith("me");
    rerender(<SetSearch {...props} value="me" />);
    expect(box).toHaveValue("me");
    rerender(<SetSearch {...props} value="" />);
    expect(box).toHaveValue("");
  });
});
