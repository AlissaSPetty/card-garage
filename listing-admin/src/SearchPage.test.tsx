import { useEffect, type ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
/** Returned by `suggestionFor` to model a rescue lookup still in flight. */
const SUGGESTION_PENDING = "pending" as const;
let suggestionFor:
  | ((query: string) => { original: string; corrected: string; rarityValues: string[] } | null | typeof SUGGESTION_PENDING)
  | null = null;
vi.mock("./searchSuggest", () => ({
  useSearchSuggestion: (query: string, enabled: boolean) => {
    suggestEnabledCalls.push({ query, enabled });
    const v = suggestionFor?.(query);
    return { data: enabled ? (v === SUGGESTION_PENDING ? undefined : (v ?? null)) : undefined };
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
  seenKeys.length = 0;
  suggestionFor = null;
});

/** Every distinct location.key the router produced, in order (navigation count). */
const seenKeys: string[] = [];
function LocProbe() {
  const loc = useLocation();
  useEffect(() => {
    if (seenKeys[seenKeys.length - 1] !== loc.key) seenKeys.push(loc.key);
  }, [loc.key]);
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

/**
 * The header's pick is a PUSH navigation carrying the scroll state; SearchPage
 * ignores that state on POP (Back/Forward, and the initial entry). So a
 * `state` option renders the URL plainly, then PUSHes the same URL with the
 * state on mount — exactly what a pick from another page does.
 */
function PushOnMount({ to, state }: { to: string; state: unknown }) {
  const navigate = useNavigate();
  useEffect(() => {
    navigate(to, { state });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/** Back / Forward buttons standing in for the browser's. */
function HistoryButtons() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate(-1)}>history-back</button>
      <button type="button" onClick={() => navigate(1)}>history-forward</button>
    </>
  );
}

function harness(
  path: string,
  opts: { state?: unknown; navTo?: { to: string; state?: unknown }; qc?: QueryClient } = {},
): ReactElement {
  const qc = opts.qc ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <SearchPage session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />
        <LocProbe />
        {opts.state !== undefined && <PushOnMount to={path} state={opts.state} />}
        {opts.navTo && <NavTo to={opts.navTo.to} state={opts.navTo.state} />}
        <HistoryButtons />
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
      // The notice can render before the corrected term's fetch is issued
      // (it lands in a later effect), so wait for that 4th call — asserting
      // on the spot raced under CI load.
      await waitFor(() => expect(fetchSingles.mock.calls.length).toBeGreaterThanOrEqual(4));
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

    it("a Sealed pick (exact=1&tab=sealed) filters sealed exactly; cards search the name as a plain phrase, with no ladder and no zero-result log", async () => {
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
      // Cards: not exact, searched at tier 0 (the plain phrase), never climbing.
      await waitFor(() =>
        expect(fetchSingles).toHaveBeenCalledWith(expect.objectContaining({ exactName: undefined, nameTier: 0 })),
      );
      await waitFor(() => expect(screen.getByRole("tab", { name: /Cards · 0/ })).toBeInTheDocument());
      expect(fetchSingles.mock.calls.every(([a]) => (a as { nameTier: number }).nameTier === 0)).toBe(true);
      // Neither ladder (nor its typo-correction lookup) runs for a pick...
      expect(suggestEnabledCalls.every((c) => c.enabled === false)).toBe(true);
      // ...and the empty Cards section is NOT logged as a failed search: the
      // product name was picked, not typed.
      expect(logZeroResult).not.toHaveBeenCalled();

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

  describe("auto tab: Cards empty after the whole ladder, Sealed has rows", () => {
    const sealedRows = { rows: [{ id: "s1" }, { id: "s2" }], total: 42 };
    const sealedTabSelected = () => screen.getByRole("tab", { name: /Sealed/ }).getAttribute("aria-selected") === "true";

    it("lands on Sealed with no navigation (no history entry, no tab param), Cards · 0 still visible", async () => {
      fetchSingles.mockResolvedValue({ rows: [], total: 0 });
      fetchSealed.mockResolvedValue(sealedRows);
      render(harness("/search?q=booster+bundle"));
      await waitFor(() => expect(screen.getByTestId("sealed-grid")).toHaveTextContent("2 rows / 42 total"));
      expect(sealedTabSelected()).toBe(true);
      expect(screen.getByRole("tab", { name: /Cards · 0/ })).toBeInTheDocument();
      // The whole ladder ran first (tiers 0, 1, 2 + the rescue lookup).
      expect(fetchSingles.mock.calls.map((c) => (c[0] as { nameTier: number }).nameTier)).toEqual([0, 1, 2]);
      expect(screen.getByTestId("loc").textContent).toBe("/search?q=booster+bundle");
      expect(seenKeys).toHaveLength(1);
    });

    it("does not flip mid-ladder: while a later rung is still in flight, Cards stays", async () => {
      fetchSingles.mockImplementation((a: { nameTier: number }) =>
        a.nameTier < 2 ? Promise.resolve({ rows: [], total: 0 }) : new Promise(() => {}),
      );
      fetchSealed.mockResolvedValue(sealedRows);
      render(harness("/search?q=booster+bundle"));
      await waitFor(() =>
        expect(fetchSingles).toHaveBeenCalledWith(expect.objectContaining({ nameTier: 2 })),
      );
      await waitFor(() => expect(screen.getByRole("tab", { name: /Sealed · 42/ })).toBeInTheDocument());
      expect(screen.getByTestId("singles-grid")).toBeInTheDocument();
      expect(sealedTabSelected()).toBe(false);
    });

    it("does not flip while the typo-correction lookup is still in flight", async () => {
      fetchSingles.mockResolvedValue({ rows: [], total: 0 });
      fetchSealed.mockResolvedValue(sealedRows);
      suggestionFor = () => SUGGESTION_PENDING;
      render(harness("/search?q=booster+bundle"));
      await waitFor(() =>
        expect(fetchSingles).toHaveBeenCalledWith(expect.objectContaining({ nameTier: 2 })),
      );
      await waitFor(() => expect(suggestEnabledCalls.some((c) => c.enabled)).toBe(true));
      await new Promise((r) => setTimeout(r, 50));
      expect(sealedTabSelected()).toBe(false);
    });

    it("does not flip when typo correction then finds cards", async () => {
      fetchSingles.mockImplementation((a: { filters: { name: string } }) =>
        Promise.resolve(a.filters.name === "charizard" ? { rows: [{ id: "c" }], total: 55 } : { rows: [], total: 0 }),
      );
      fetchSealed.mockResolvedValue(sealedRows);
      suggestionFor = (q) => (q === "charizrd" ? { original: "charizrd", corrected: "charizard", rarityValues: [] } : null);
      render(harness("/search?q=charizrd"));
      await waitFor(() => expect(screen.getByTestId("singles-grid")).toHaveTextContent("1 rows / 55 total"));
      expect(sealedTabSelected()).toBe(false);
    });

    it.each([
      ["an explicit tab=cards param", "/search?q=booster+bundle&tab=cards", { rows: [], total: 0 }, sealedRows],
      ["Cards has rows", "/search?q=charizard", { rows: [{ id: "c" }], total: 3 }, sealedRows],
      ["Sealed is empty too", "/search?q=zzzznope", { rows: [], total: 0 }, { rows: [], total: 0 }],
      ["an exact pick (exact=1, old link without tab)", "/search?q=Booster+Bundle&exact=1", { rows: [], total: 0 }, sealedRows],
    ])("stays on Cards with %s", async (_label, path, singles, sealed) => {
      fetchSingles.mockResolvedValue(singles);
      fetchSealed.mockResolvedValue(sealed);
      render(harness(path));
      await waitFor(() => expect(fetchSealed).toHaveBeenCalled());
      await waitFor(() => expect(screen.getByRole("tab", { name: /Sealed · \d+/ })).toBeInTheDocument());
      await waitFor(() => expect(screen.getByRole("tab", { name: /Cards · \d+/ })).toBeInTheDocument());
      // Give any (wrong) flip a chance to land.
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.getByTestId("singles-grid")).toBeInTheDocument();
      expect(sealedTabSelected()).toBe(false);
    });

    it("never flips back; a Cards click is explicit and sticks; a new term re-evaluates", async () => {
      fetchSingles.mockImplementation((a: { filters: { name: string } }) =>
        Promise.resolve(a.filters.name === "charizard" ? { rows: [{ id: "c" }], total: 55 } : { rows: [], total: 0 }),
      );
      fetchSealed.mockResolvedValue(sealedRows);
      render(harness("/search?q=booster+bundle", { navTo: { to: "/search?q=charizard" } }));
      await waitFor(() => expect(sealedTabSelected()).toBe(true));

      // Explicit click on Cards: written out, so "absent = auto" cannot win.
      fireEvent.click(screen.getByRole("tab", { name: /Cards/ }));
      expect(screen.getByTestId("loc")).toHaveTextContent("tab=cards");
      expect(screen.getByTestId("singles-grid")).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 50));
      expect(sealedTabSelected()).toBe(false);

      // A new term (no tab param, as a fresh search) re-evaluates: cards found -> Cards.
      fireEvent.click(screen.getByRole("button", { name: /^nav / }));
      await waitFor(() => expect(screen.getByTestId("singles-grid")).toHaveTextContent("1 rows / 55 total"));
      expect(sealedTabSelected()).toBe(false);
    });

    describe("scroll latch interplay", () => {
      let scrollSpy: ReturnType<typeof vi.fn>;
      beforeEach(() => {
        scrollSpy = vi.fn();
        Element.prototype.scrollIntoView = scrollSpy as unknown as Element["scrollIntoView"];
      });

      it("a plain typed search that auto-flips never scrolls", async () => {
        fetchSingles.mockResolvedValue({ rows: [], total: 0 });
        fetchSealed.mockResolvedValue(sealedRows);
        render(harness("/search?q=booster+bundle"));
        await waitFor(() => expect(sealedTabSelected()).toBe(true));
        expect(scrollSpy).not.toHaveBeenCalled();
      });

      it("with a latch armed, the flip neither scrolls by itself nor counts as a navigation", async () => {
        let resolveSealed!: (v: unknown) => void;
        fetchSingles.mockResolvedValue({ rows: [], total: 0 });
        fetchSealed.mockReturnValue(new Promise((r) => (resolveSealed = r)));
        render(harness("/search?q=booster+bundle", { state: { scrollToResults: true } }));
        expect(scrollSpy).toHaveBeenCalledTimes(1);
        // Cards lands (empty, ladder finished) -> the latch's one re-assert.
        await waitFor(() => expect(fetchSingles).toHaveBeenCalledWith(expect.objectContaining({ nameTier: 2 })));
        await waitFor(() => expect(scrollSpy).toHaveBeenCalledTimes(2));
        const keys = seenKeys.length;
        resolveSealed(sealedRows);
        await waitFor(() => expect(sealedTabSelected()).toBe(true));
        await new Promise((r) => setTimeout(r, 50));
        expect(scrollSpy).toHaveBeenCalledTimes(2);
        expect(seenKeys).toHaveLength(keys);
      });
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

    it("moves focus to the results region on a pick (keyboard place kept, mobile keyboard dropped)", async () => {
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 1 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      render(harness("/search?q=Mewtwo&exact=1&tab=cards", { state: { scrollToResults: true } }));
      const region = screen.getByRole("region", { name: "Card results" });
      expect(document.activeElement).toBe(region);
      expect(region.getAttribute("tabindex")).toBe("-1");
    });

    it("S1: View more while the section is already loaded scrolls once and arms nothing — a later refetch or sort change does not scroll", async () => {
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 22 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

      render(
        harness("/search?q=char", {
          qc,
          navTo: { to: "/search?q=char&tab=cards", state: { scrollToResults: true } },
        }),
      );
      await waitFor(() => expect(screen.getByTestId("singles-grid")).toHaveTextContent("1 rows / 22 total"));
      expect(scrollSpy).not.toHaveBeenCalled();

      // Same query key -> the section is already landed at navigation time.
      fireEvent.click(screen.getByRole("button", { name: /^nav / }));
      expect(scrollSpy).toHaveBeenCalledTimes(1);

      // A background refetch of the SAME query (window-focus refetch after
      // staleTime, an invalidation) — no navigation involved — must not
      // fire a leftover re-assert.
      let resolveRefetch!: (v: unknown) => void;
      fetchSingles.mockReturnValueOnce(new Promise((r) => (resolveRefetch = r)));
      act(() => {
        void qc.invalidateQueries({ queryKey: ["search-singles"] });
      });
      await waitFor(() => expect(qc.isFetching({ queryKey: ["search-singles"] })).toBeGreaterThan(0));
      await act(async () => resolveRefetch({ rows: [{ id: "a" }], total: 22 }));
      await waitFor(() => expect(qc.isFetching({ queryKey: ["search-singles"] })).toBe(0));
      expect(scrollSpy).toHaveBeenCalledTimes(1);

      // Nor does a sort change.
      fireEvent.click(screen.getByRole("button", { name: /^Name/ }));
      await waitFor(() =>
        expect(fetchSingles).toHaveBeenLastCalledWith(
          expect.objectContaining({ filters: expect.objectContaining({ sort: expect.stringMatching(/^name_/) }) }),
        ),
      );
      await waitFor(() => expect(screen.getByTestId("singles-grid")).toHaveTextContent("1 rows / 22 total"));
      expect(scrollSpy).toHaveBeenCalledTimes(1);
    });

    it("a pick with a new q (from a paged /search) is ONE navigation and re-asserts once on landing", async () => {
      fetchSingles.mockResolvedValueOnce({ rows: [{ id: "a" }], total: 22 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      render(
        harness("/search?q=char&cpage=2", {
          navTo: { to: "/search?q=Charizard+ex&exact=1&tab=cards", state: { scrollToResults: true } },
        }),
      );
      await waitFor(() => expect(screen.getByTestId("singles-grid")).toHaveTextContent("22 total"));

      let resolve!: (v: unknown) => void;
      fetchSingles.mockReturnValue(new Promise((r) => (resolve = r)));
      const keysBefore = seenKeys.length;
      fireEvent.click(screen.getByRole("button", { name: /^nav / }));
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.getByTestId("loc")).toHaveTextContent("/search?q=Charizard+ex&exact=1&tab=cards"));
      // The pick URL carries no page param, so the page's q-change reset has
      // nothing to drop and makes NO navigation of its own (no second key,
      // nothing to strip the scroll state).
      expect(seenKeys.length).toBe(keysBefore + 1);

      resolve({ rows: [{ id: "b" }], total: 29 });
      await waitFor(() => expect(scrollSpy).toHaveBeenCalledTimes(2));
    });

    it("user scrolling before the data lands cancels the re-assert", async () => {
      fetchSingles.mockResolvedValueOnce({ rows: [{ id: "a" }], total: 22 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      render(
        harness("/search?q=char&cpage=2", {
          navTo: { to: "/search?q=Charizard+ex&exact=1&tab=cards", state: { scrollToResults: true } },
        }),
      );
      await waitFor(() => expect(screen.getByTestId("singles-grid")).toHaveTextContent("22 total"));

      let resolve!: (v: unknown) => void;
      fetchSingles.mockReturnValue(new Promise((r) => (resolve = r)));
      fireEvent.click(screen.getByRole("button", { name: /^nav / }));
      await waitFor(() => expect(screen.getByTestId("loc")).not.toHaveTextContent("cpage"));
      expect(scrollSpy).toHaveBeenCalledTimes(1);

      // Keyboard scrolling (PageDown) counts as the user taking over.
      fireEvent.keyDown(window, { key: "PageDown" });
      resolve({ rows: [{ id: "b" }], total: 29 });
      await waitFor(() => expect(screen.getByTestId("singles-grid")).toHaveTextContent("29 total"));
      expect(scrollSpy).toHaveBeenCalledTimes(1);
    });

    it("a typed q change on a paged /search still resets the page (one replace, page param dropped)", async () => {
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 22 });
      fetchSealed.mockResolvedValue({ rows: [], total: 0 });
      render(harness("/search?q=char&cpage=2&spage=3", { navTo: { to: "/search?q=charizard&cpage=2&spage=3" } }));
      await waitFor(() => expect(screen.getByTestId("singles-grid")).toHaveTextContent("22 total"));
      fireEvent.click(screen.getByRole("button", { name: /^nav / }));
      await waitFor(() => expect(screen.getByTestId("loc")).toHaveTextContent("/search?q=charizard"));
      expect(screen.getByTestId("loc").textContent).toBe("/search?q=charizard");
      expect(scrollSpy).not.toHaveBeenCalled();
    });

    // Arms a latch: a pick whose data is still loading.
    async function armedPick(extra: Parameters<typeof harness>[1] = {}) {
      let resolveSingles!: (v: unknown) => void;
      let resolveSealed!: (v: unknown) => void;
      fetchSingles.mockReturnValue(new Promise((r) => (resolveSingles = r)));
      fetchSealed.mockReturnValue(new Promise((r) => (resolveSealed = r)));
      render(harness("/search?q=Pikachu+ex&exact=1&tab=cards", { state: { scrollToResults: true }, ...extra }));
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      return {
        land: async () => {
          resolveSingles({ rows: [{ id: "a" }], total: 19 });
          resolveSealed({ rows: [{ id: "s" }], total: 3 });
          await waitFor(() => expect(screen.getByRole("tab", { name: /Cards · 19/ })).toBeInTheDocument());
          await waitFor(() => expect(screen.getByRole("tab", { name: /Sealed · 3/ })).toBeInTheDocument());
        },
      };
    }

    it("C6: the re-assert window is bounded — data landing after 8 s does not scroll", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
      try {
        const { land } = await armedPick();
        act(() => vi.advanceTimersByTime(8000));
        await land();
        expect(scrollSpy).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("C6: just inside the window the re-assert still fires", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
      try {
        const { land } = await armedPick();
        act(() => vi.advanceTimersByTime(7000));
        await land();
        expect(scrollSpy).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("C6: a pointerdown (click, scrollbar drag) cancels the re-assert", async () => {
      const { land } = await armedPick();
      fireEvent.pointerDown(window);
      await land();
      expect(scrollSpy).toHaveBeenCalledTimes(1);
    });

    it("C6: a wheel cancels the re-assert", async () => {
      const { land } = await armedPick();
      fireEvent.wheel(window);
      await land();
      expect(scrollSpy).toHaveBeenCalledTimes(1);
    });

    it("C6: any other navigation (a tab click) disarms it", async () => {
      const { land } = await armedPick();
      // A click on the tab is the user moving on; fireEvent.click sends no
      // pointerdown, so only the navigation disarm is under test here.
      fireEvent.click(screen.getByRole("tab", { name: /Sealed/ }));
      expect(screen.getByTestId("loc")).toHaveTextContent("tab=sealed");
      await land();
      expect(scrollSpy).toHaveBeenCalledTimes(1);
    });

    it("C1: Back / Forward onto a pick's history entry does not scroll or steal focus again", async () => {
      fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 19 });
      fetchSealed.mockResolvedValue({ rows: [{ id: "s" }], total: 3 });
      render(harness("/search?q=Pikachu+ex&exact=1&tab=cards", { state: { scrollToResults: true } }));
      await waitFor(() => expect(screen.getByRole("tab", { name: /Cards · 19/ })).toBeInTheDocument());
      const afterPick = scrollSpy.mock.calls.length;
      expect(afterPick).toBeGreaterThanOrEqual(1);

      // The user moves on (tab switch = a new entry), focus elsewhere...
      fireEvent.click(screen.getByRole("tab", { name: /Sealed/ }));
      const back = screen.getByRole("button", { name: "history-back" });
      back.focus();
      // ...then Back onto the pick's entry: state is still on that entry.
      fireEvent.click(back);
      expect(screen.getByTestId("loc")).toHaveTextContent("tab=cards");
      expect(scrollSpy).toHaveBeenCalledTimes(afterPick);
      expect(document.activeElement).toBe(back);

      // Forward and Back again: still nothing.
      fireEvent.click(screen.getByRole("button", { name: "history-forward" }));
      fireEvent.click(screen.getByRole("button", { name: "history-back" }));
      expect(scrollSpy).toHaveBeenCalledTimes(afterPick);
    });

    describe("C4: touch devices re-assert once when the on-screen keyboard closes", () => {
      let viewport: EventTarget & { height: number };
      let coarse: boolean;
      beforeEach(() => {
        viewport = Object.assign(new EventTarget(), { height: 500 });
        coarse = true;
        Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
        Object.defineProperty(window, "matchMedia", {
          configurable: true,
          value: (q: string) => ({ matches: q === "(pointer: coarse)" ? coarse : false }),
        });
      });
      afterEach(() => {
        delete (window as { visualViewport?: unknown }).visualViewport;
        delete (window as { matchMedia?: unknown }).matchMedia;
      });

      async function landedViewMore() {
        fetchSingles.mockResolvedValue({ rows: [{ id: "a" }], total: 22 });
        fetchSealed.mockResolvedValue({ rows: [], total: 0 });
        render(
          harness("/search?q=char", {
            navTo: { to: "/search?q=char&tab=cards", state: { scrollToResults: true } },
          }),
        );
        await waitFor(() => expect(screen.getByTestId("singles-grid")).toHaveTextContent("22 total"));
        fireEvent.click(screen.getByRole("button", { name: /^nav / }));
        expect(scrollSpy).toHaveBeenCalledTimes(1);
      }

      const resize = (height: number) =>
        act(() => {
          viewport.height = height;
          viewport.dispatchEvent(new Event("resize"));
        });

      it("even when the section was already loaded: one extra scroll when the viewport GROWS (keyboard closing), no more", async () => {
        await landedViewMore();
        resize(800);
        expect(scrollSpy).toHaveBeenCalledTimes(2);
        resize(844);
        expect(scrollSpy).toHaveBeenCalledTimes(2);
      });

      it("a shrinking resize (rotation to landscape, browser bars) does not count", async () => {
        await landedViewMore();
        resize(390);
        expect(scrollSpy).toHaveBeenCalledTimes(1);
        // ...and does not use up the trigger: a later keyboard-close growth still fires.
        resize(800);
        expect(scrollSpy).toHaveBeenCalledTimes(2);
      });

      it("not on a fine-pointer (desktop) device", async () => {
        coarse = false;
        await landedViewMore();
        resize(800);
        expect(scrollSpy).toHaveBeenCalledTimes(1);
      });

      it("user input before the resize cancels it", async () => {
        await landedViewMore();
        fireEvent.touchMove(window);
        resize(800);
        expect(scrollSpy).toHaveBeenCalledTimes(1);
      });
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
