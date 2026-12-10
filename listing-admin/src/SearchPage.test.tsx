import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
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

// The suggestion hook is stubbed so a test can decide what the dictionary
// says. What is under test here is the PAGE's half of the anti-loop contract:
// the `enabled` flag it computes from its strict-empty latch (and its
// opt-out), which is where the loop would live. The hook's own behaviour is
// covered by searchSuggest.test.ts.
const suggestEnabledCalls: { query: string; enabled: boolean }[] = [];
let suggestionFor: ((query: string) => { original: string; corrected: string; rarityValues: string[] } | null) | null =
  null;
vi.mock("./searchSuggest", () => ({
  useSearchSuggestion: (query: string, enabled: boolean) => {
    suggestEnabledCalls.push({ query, enabled });
    return { data: enabled ? (suggestionFor?.(query) ?? null) : undefined };
  },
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
  suggestEnabledCalls.length = 0;
  suggestionFor = null;
});

function LocProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

/** Stands in for the header: navigates within the SAME mounted page. */
function NavTo({ to, state }: { to: string; state?: unknown }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(to, { state })}>
      nav {to}
    </button>
  );
}

function harness(
  path: string,
  opts: { state?: unknown; navTo?: { to: string; state?: unknown } } = {},
): ReactElement {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const [pathname, search = ""] = path.split("?");
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[{ pathname, search: search ? `?${search}` : "", state: opts.state }]}>
        <SearchPage session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />
        <LocProbe />
        {opts.navTo && <NavTo to={opts.navTo.to} state={opts.navTo.state} />}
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
    expect(screen.getByRole("tab", { name: /Sealed · 3/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Cards · 42/ })).toBeInTheDocument();
    expect(screen.getByText(/Results for/)).toBeInTheDocument();

    // Switching surfaces the sealed grid and hides the cards one.
    fireEvent.click(screen.getByRole("tab", { name: /Sealed/ }));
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

  it("restores the active tab, sealed filters and page from the URL", async () => {
    fetchSingles.mockResolvedValue({ rows: [], total: 0 });
    fetchSealed.mockResolvedValue({ rows: [{ id: "s1" }], total: 20 });

    render(harness("/search?q=box&tab=sealed&scat=booster_box&ssort=price_high&spage=2"));

    // Sealed tab is active from the URL (cards grid not mounted).
    await waitFor(() => {
      expect(screen.getByTestId("sealed-grid")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("singles-grid")).not.toBeInTheDocument();

    // The sealed query reflects every restored param.
    expect(fetchSealed).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 2,
        filters: expect.objectContaining({
          name: "box",
          category: "booster_box",
          sort: "price_high",
        }),
      }),
    );
  });

  it("writes the active tab into the URL when toggled (shareable/back-navigable)", async () => {
    fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 1 });
    fetchSealed.mockResolvedValue({ rows: [], total: 0 });

    render(harness("/search?q=charizard"));

    await waitFor(() => {
      expect(screen.getByTestId("singles-grid")).toBeInTheDocument();
    });
    // Default tab isn't written (absent = default).
    expect(screen.getByTestId("loc")).not.toHaveTextContent("tab=");

    fireEvent.click(screen.getByRole("tab", { name: /Sealed/ }));
    await waitFor(() => {
      expect(screen.getByTestId("loc")).toHaveTextContent("tab=sealed");
    });
    // q is preserved alongside the new tab param.
    expect(screen.getByTestId("loc")).toHaveTextContent("q=charizard");
  });

  // ── Typo correction (fuzzy search phase 2) ────────────────────────────────
  describe("typo correction fallback", () => {
    it("searches at tier 0 and stops there when the phrase matches", async () => {
      // The cost check: escalation must be free for a query that works.
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 1 });
      fetchSealed.mockResolvedValue({ rows: [{ id: "s1" }], total: 2 });

      render(harness("/search?q=charizard"));

      await waitFor(() => expect(screen.getByTestId("singles-grid")).toBeInTheDocument());
      await new Promise((r) => setTimeout(r, 300));

      expect(fetchSingles).toHaveBeenCalledWith(expect.objectContaining({ nameTier: 0 }));
      expect(fetchSealed).toHaveBeenCalledWith(expect.objectContaining({ nameTier: 0 }));
      // One fetch per section — no rung was probed that did not need probing.
      expect(fetchSingles.mock.calls).toHaveLength(1);
      expect(fetchSealed.mock.calls).toHaveLength(1);
    });

    it("climbs 0 -> 1 -> 2 while a section stays empty, then reaches correction", async () => {
      // Each rung is a separate fetch, in order, and tier 3 is only reachable
      // after the last one comes up empty.
      fetchSingles.mockResolvedValue({ rows: [], total: 0 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      suggestionFor = (q) =>
        q === "charizrd" ? { original: "charizrd", corrected: "charizard", rarityValues: [] } : null;

      render(harness("/search?q=charizrd"));

      await screen.findByText(/Showing results for/);
      const tiers = fetchSingles.mock.calls.map(
        (c) => (c[0] as { nameTier: number; filters: { name: string } }).nameTier,
      );
      const names = fetchSingles.mock.calls.map(
        (c) => (c[0] as { filters: { name: string } }).filters.name,
      );
      expect(tiers.slice(0, 3)).toEqual([0, 1, 2]);
      expect(names.slice(0, 3)).toEqual(["charizrd", "charizrd", "charizrd"]);
      // …and the correction re-enters the ladder at the most precise rung.
      expect(tiers[3]).toBe(0);
      expect(names[3]).toBe("charizard");
    });

    it("never widens a search that already returns rows", async () => {
      // The whole discipline: correction runs ONLY where the user currently
      // gets nothing, so a working query keeps its exact present precision.
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 1 });
      fetchSealed.mockResolvedValue({ rows: [{ id: "s1" }], total: 2 });
      suggestionFor = () => ({ original: "charizard", corrected: "charmander", rarityValues: [] });

      render(harness("/search?q=charizard"));

      await waitFor(() => expect(screen.getByTestId("singles-grid")).toBeInTheDocument());
      await new Promise((r) => setTimeout(r, 300));
      expect(suggestEnabledCalls.every((c) => c.enabled === false)).toBe(true);
      expect(screen.queryByText(/Showing results for/)).not.toBeInTheDocument();
    });

    it("enables the fallback for the section that came back empty", async () => {
      fetchSingles.mockResolvedValue({ rows: [], total: 0 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });

      render(harness("/search?q=charizrd"));

      await waitFor(() => expect(suggestEnabledCalls.some((c) => c.enabled)).toBe(true));
    });

    it("auto-applies the correction, re-runs the section, and says so", async () => {
      fetchSingles.mockImplementation(
        ({ filters }: { filters: { name: string } }) =>
          filters.name === "charizard"
            ? Promise.resolve({ rows: [{ id: "a" }], total: 7 })
            : Promise.resolve({ rows: [], total: 0 }),
      );
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      suggestionFor = (q) =>
        q === "charizrd" ? { original: "charizrd", corrected: "charizard", rarityValues: [] } : null;

      render(harness("/search?q=charizrd"));

      const notice = await screen.findByText(/Showing results for/);
      expect(notice).toHaveTextContent("charizard");
      await waitFor(() =>
        expect(screen.getByTestId("singles-grid")).toHaveTextContent("1 rows / 7 total"),
      );
      // The URL still carries what the user typed — the correction is a view
      // over their query, not an edit of it.
      expect(screen.getByTestId("loc")).toHaveTextContent("q=charizrd");
    });

    it("still logs the ORIGINAL failing term once the correction rescued it", async () => {
      // The operator's only signal that search failed is the term as typed.
      // A rescued search still failed as typed.
      fetchSingles.mockImplementation(
        ({ filters }: { filters: { name: string } }) =>
          filters.name === "charizard"
            ? Promise.resolve({ rows: [{ id: "a" }], total: 7 })
            : Promise.resolve({ rows: [], total: 0 }),
      );
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      suggestionFor = (q) =>
        q === "charizrd" ? { original: "charizrd", corrected: "charizard", rarityValues: [] } : null;

      render(harness("/search?q=charizrd"));

      await screen.findByText(/Showing results for/);
      await waitFor(() =>
        expect(logZeroResult).toHaveBeenCalledWith(
          expect.objectContaining({ query: "charizrd", catalogMode: "singles" }),
        ),
      );
      // …and never for the corrected spelling, which did not fail.
      expect(logZeroResult).not.toHaveBeenCalledWith(
        expect.objectContaining({ query: "charizard" }),
      );
    });

    it("does not oscillate once the corrected result comes back non-empty", async () => {
      // THE hazard: gate the suggestion on the LIVE row count and it goes
      // 0 rows → correct → non-zero → withdraw → 0 rows → … forever, one grid
      // fetch per cycle.
      fetchSingles.mockImplementation(
        ({ filters }: { filters: { name: string } }) =>
          filters.name === "charizard"
            ? Promise.resolve({ rows: [{ id: "a" }], total: 7 })
            : Promise.resolve({ rows: [], total: 0 }),
      );
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      suggestionFor = (q) =>
        q === "charizrd" ? { original: "charizrd", corrected: "charizard", rarityValues: [] } : null;

      render(harness("/search?q=charizrd"));
      await screen.findByText(/Showing results for/);
      // Sample only once the corrected term's own fetch has landed: the notice
      // can render before that (legitimate) fetch fires, which read as a 4th
      // call and flaked CI (expected 4 to be 3).
      await waitFor(() =>
        expect(screen.getByTestId("singles-grid")).toHaveTextContent("1 rows / 7 total"),
      );

      const settled = fetchSingles.mock.calls.length;
      await new Promise((r) => setTimeout(r, 300));
      expect(fetchSingles.mock.calls.length).toBe(settled);
      expect(screen.getByText(/Showing results for/)).toBeInTheDocument();
    });

    it("undo pins the typed term and stops correcting it", async () => {
      fetchSingles.mockImplementation(
        ({ filters }: { filters: { name: string } }) =>
          filters.name === "charizard"
            ? Promise.resolve({ rows: [{ id: "a" }], total: 7 })
            : Promise.resolve({ rows: [], total: 0 }),
      );
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      suggestionFor = (q) =>
        q === "charizrd" ? { original: "charizrd", corrected: "charizard", rarityValues: [] } : null;

      render(harness("/search?q=charizrd"));
      await screen.findByText(/Showing results for/);

      fireEvent.click(screen.getByRole("button", { name: /Search instead for/ }));
      await waitFor(() =>
        expect(screen.queryByText(/Showing results for/)).not.toBeInTheDocument(),
      );
      // The strict term is empty again — the exact state that produced the
      // correction the first time — so the opt-out has to hold it off.
      await new Promise((r) => setTimeout(r, 300));
      expect(screen.queryByText(/Showing results for/)).not.toBeInTheDocument();
      expect(suggestEnabledCalls.at(-1)?.enabled).toBe(false);
      expect(screen.getByTestId("singles-grid")).toHaveTextContent("0 rows / 0 total");
    });
  });

  /**
   * ── RARITY FILTER + ROUTING (phase 5) ───────────────────────────────────
   * /search gets the same treatment as the dashboard, from the same shared
   * pieces — routing is SINGLES ONLY, and an explicit `crar` pick wins over
   * an inferred one.
   */
  describe("rarity", () => {
    it("applies a routed rarity to the singles fetch and discloses it", async () => {
      fetchSingles.mockResolvedValue({ rows: [], total: 0 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      suggestionFor = (q) =>
        q === "charizard illustration rare"
          ? {
              original: q,
              corrected: "charizard",
              rarityValues: ["Illustration Rare", "Special Illustration Rare"],
            }
          : null;

      render(harness("/search?q=charizard+illustration+rare"));

      const notice = await screen.findByText(/Showing results for/, undefined, { timeout: 4000 });
      expect(notice).toHaveTextContent("Illustration Rare, Special Illustration Rare");
      // BOTH halves of the rescue reach the query: the rewritten name AND the
      // rarity it routed. Applying only the name would silently return the
      // wrong rows.
      await waitFor(() =>
        expect(fetchSingles).toHaveBeenCalledWith(
          expect.objectContaining({
            filters: expect.objectContaining({
              name: "charizard",
              rarityValues: ["Illustration Rare", "Special Illustration Rare"],
            }),
          }),
        ),
      );
      // Sealed never routes — its rarity column is blank / Code Card / Promo.
      expect(fetchSealed).not.toHaveBeenCalledWith(
        expect.objectContaining({ filters: expect.objectContaining({ rarityValues: expect.anything() }) }),
      );
    });

    it("reads an explicit rarity pick from the URL and counts it as a filter", async () => {
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 1 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });

      render(harness("/search?q=charizard&crar=Secret+Rare"));

      await waitFor(() =>
        expect(fetchSingles).toHaveBeenCalledWith(
          expect.objectContaining({
            filters: expect.objectContaining({ rarityValues: ["Secret Rare"] }),
          }),
        ),
      );
      expect(screen.getByRole("button", { name: /Reset filters/i })).toBeEnabled();
    });
  });

  describe("exact-name mode (?exact=1, from the header autocomplete pick)", () => {
    it("searches name_base exactly and never escalates the relaxation ladder", async () => {
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 19 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });

      render(harness("/search?q=Pikachu+ex&exact=1"));

      await waitFor(() =>
        expect(fetchSingles).toHaveBeenCalledWith(
          expect.objectContaining({ exactName: "Pikachu ex" }),
        ),
      );
      // Defaults to the Cards tab.
      expect(screen.getByTestId("singles-grid")).toBeInTheDocument();
      // Never asks the suggestion/ladder machinery anything in exact mode.
      expect(suggestEnabledCalls.every((c) => c.enabled === false)).toBe(true);
      expect(screen.queryByText(/Showing results for/)).not.toBeInTheDocument();
    });

    it("shows the exact-name notice, and 'Show all matches' drops exact and reruns the typed term normally", async () => {
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 19 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });

      render(harness("/search?q=Pikachu+ex&exact=1"));

      await waitFor(() =>
        expect(fetchSingles).toHaveBeenCalledWith(expect.objectContaining({ exactName: "Pikachu ex" })),
      );
      expect(screen.getByText(/Exact name:/)).toHaveTextContent("Pikachu ex");

      fetchSingles.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Show all matches" }));

      await waitFor(() =>
        expect(fetchSingles).toHaveBeenCalledWith(
          expect.objectContaining({ exactName: undefined }),
        ),
      );
      expect(screen.queryByText(/Exact name:/)).not.toBeInTheDocument();
    });

    it("does not log a zero-result event in exact mode even when nothing matches", async () => {
      fetchSingles.mockResolvedValue({ rows: [], total: 0 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });

      render(harness("/search?q=Pikachu+ex&exact=1"));

      await waitFor(() => expect(fetchSingles).toHaveBeenCalled());
      expect(logZeroResult).not.toHaveBeenCalledWith(
        expect.objectContaining({ catalogMode: "singles" }),
      );
    });

    it("leaves the sealed section on its normal search over q for a Cards pick", async () => {
      fetchSingles.mockResolvedValue({ rows: [], total: 0 });
      fetchSealed.mockResolvedValue({ rows: [{ id: "s1" }], total: 2 });

      render(harness("/search?q=Pikachu+ex&exact=1&tab=cards"));

      await waitFor(() =>
        expect(fetchSealed).toHaveBeenCalledWith(
          expect.objectContaining({
            exactName: undefined,
            filters: expect.objectContaining({ name: "Pikachu ex" }),
          }),
        ),
      );
      expect(fetchSingles).toHaveBeenCalledWith(expect.objectContaining({ exactName: "Pikachu ex" }));
    });

    it("a Sealed pick (exact=1&tab=sealed) filters sealed exactly, bypasses its ladder, and leaves cards normal", async () => {
      fetchSingles.mockResolvedValue({ rows: [], total: 0 });
      fetchSealed.mockResolvedValue({ rows: [{ id: "s1" }], total: 1 });

      render(harness("/search?q=Surging+Sparks+Elite+Trainer+Box&exact=1&tab=sealed"));

      await waitFor(() =>
        expect(fetchSealed).toHaveBeenCalledWith(
          expect.objectContaining({ exactName: "Surging Sparks Elite Trainer Box" }),
        ),
      );
      expect(screen.getByTestId("sealed-grid")).toBeInTheDocument();
      expect(screen.getByText(/Exact name:/)).toHaveTextContent("Surging Sparks Elite Trainer Box");
      expect(fetchSingles).toHaveBeenCalledWith(expect.objectContaining({ exactName: undefined }));
      // The empty CARDS section is a normal search, so it may log; the
      // exact sealed section never does.
      await waitFor(() => expect(fetchSealed).toHaveBeenCalled());
      expect(logZeroResult).not.toHaveBeenCalledWith(expect.objectContaining({ catalogMode: "sealed" }));

      // "Show all matches" drops exact for sealed too.
      fetchSealed.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Show all matches" }));
      await waitFor(() =>
        expect(fetchSealed).toHaveBeenCalledWith(expect.objectContaining({ exactName: undefined })),
      );
      expect(screen.getByTestId("loc")).toHaveTextContent("/search?q=Surging+Sparks+Elite+Trainer+Box&tab=sealed");
    });

    it("switching tabs pins exact to the section it was picked in", async () => {
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 29 });
      fetchSealed.mockResolvedValue({ rows: [{ id: "s1" }], total: 10 });

      render(harness("/search?q=Charizard+ex&exact=1&tab=cards"));
      await waitFor(() =>
        expect(fetchSingles).toHaveBeenCalledWith(expect.objectContaining({ exactName: "Charizard ex" })),
      );

      fireEvent.click(screen.getByRole("tab", { name: /Sealed/ }));
      expect(screen.getByTestId("loc")).toHaveTextContent("exact=cards");
      expect(screen.getByTestId("loc")).toHaveTextContent("tab=sealed");
      // Sealed is NOT exact; no exact notice on the sealed tab.
      expect(fetchSealed).not.toHaveBeenCalledWith(expect.objectContaining({ exactName: "Charizard ex" }));
      expect(screen.queryByText(/Exact name:/)).not.toBeInTheDocument();

      // Back on Cards, still exact.
      fireEvent.click(screen.getByRole("tab", { name: /Cards/ }));
      expect(screen.getByText(/Exact name:/)).toBeInTheDocument();
    });
  });

  describe("scroll to results (header pick / View more)", () => {
    let scrollSpy: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      scrollSpy = vi.fn();
      Element.prototype.scrollIntoView = scrollSpy as unknown as Element["scrollIntoView"];
    });

    it("scrolls the results section into view immediately on a pick, and re-asserts once data lands", async () => {
      let resolve!: (v: unknown) => void;
      fetchSingles.mockReturnValue(new Promise((r) => (resolve = r)));
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });

      render(harness("/search?q=Pikachu+ex&exact=1&tab=cards", { state: { scrollToResults: true } }));

      // Before any data: the anchor already exists (grid in its loading
      // state) and the scroll has fired at it.
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      const target = scrollSpy.mock.contexts[0] as HTMLElement;
      expect(target.className).toBe("search-results");
      expect(target.contains(screen.getByTestId("singles-grid"))).toBe(true);
      expect(scrollSpy.mock.calls[0][0]).toMatchObject({ block: "start" });

      resolve({ rows: [{ id: "a" }], total: 19 });
      await waitFor(() => expect(scrollSpy).toHaveBeenCalledTimes(2));
    });

    it("does not scroll on a plain visit (no router state)", async () => {
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 1 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      render(harness("/search?q=charizard"));
      await waitFor(() => expect(screen.getByTestId("singles-grid")).toHaveTextContent("1 rows"));
      expect(scrollSpy).not.toHaveBeenCalled();
    });

    it("scrolls on 'View more' to the sealed tab, and again on a re-pick while already on /search (no remount)", async () => {
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 1 });
      fetchSealed.mockResolvedValue({ rows: [{ id: "s1" }], total: 37 });

      render(
        harness("/search?q=charizard&tab=sealed", {
          state: { scrollToResults: true },
          navTo: { to: "/search?q=Charizard+ex&exact=1&tab=cards", state: { scrollToResults: true } },
        }),
      );
      expect(scrollSpy).toHaveBeenCalled();
      expect((scrollSpy.mock.contexts[0] as HTMLElement).contains(screen.getByTestId("sealed-grid"))).toBe(true);
      await waitFor(() => expect(screen.getByTestId("sealed-grid")).toHaveTextContent("1 rows / 37 total"));

      scrollSpy.mockClear();
      fireEvent.click(screen.getByRole("button", { name: /^nav / }));
      await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
      expect((scrollSpy.mock.contexts[0] as HTMLElement).contains(screen.getByTestId("singles-grid"))).toBe(true);
    });
  });
});
