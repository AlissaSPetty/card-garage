import type { ReactElement } from "react";
import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PokemonDashboard from "./PokemonDashboard";

const mockRpc = vi.fn();
const mockFrom = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: { access_token: "t", user: { id: "u1" } } },
      }),
    },
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn(() =>
        Promise.resolve("subscribed"),
      ),
    })),
    removeChannel: vi.fn(),
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: (...args: unknown[]) => mockFrom(...args),
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

// Shape of list_pokemon_series_groups() (migration 20260929000000): rows
// arrive pre-ordered — main tier newest-first, then secondary alphabetical.
const SERIES_GROUP_ROWS = [
  {
    group_key: "me",
    display_name: "Mega Evolution",
    tier: "main",
    sort_newest: "2026-09-16",
    series_values: ["ME", "MEE"],
  },
  {
    group_key: "sm",
    display_name: "Sun & Moon",
    tier: "main",
    sort_newest: "2019-11-01",
    series_values: ["SM - LOST THUNDER", "SM PROMOS"],
  },
  {
    group_key: "burger-king-promos",
    display_name: "Burger King Promos",
    tier: "secondary",
    sort_newest: "2026-07-28",
    series_values: ["BURGER KING PROMOS"],
  },
];

beforeEach(() => {
  // The in-page Singles/Sealed Products toggle was removed; catalogMode now
  // follows the sticky header's Cards/Sealed switch (useDomain, persisted to
  // this key) instead. Clear it so one test's mode choice can't leak into
  // the next.
  localStorage.removeItem("listing-admin-domain");

  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      json: async () => ({ ok: true }),
    }),
  );

  mockRpc.mockImplementation((name: string) => {
    if (name === "listing_catalog_status") {
      return Promise.resolve({
        data: [{ generation: 1, ingest_running: false }],
        error: null,
      });
    }
    if (name === "list_pokemon_series_groups") {
      return Promise.resolve({ data: SERIES_GROUP_ROWS, error: null });
    }
    if (name === "newest_default_grid_group_filters") {
      return Promise.resolve({
        data: [{ series_group: "me", card_set: "ME05: Pitch Black" }],
        error: null,
      });
    }
    if (name === "list_pokemon_card_rarities") {
      // The real singles vocabulary, trimmed to the values these tests use
      // (migration 20261068000000; full 28-value list + counts in its header).
      return Promise.resolve({
        data: [
          { rarity: "Rare", card_count: 3535 },
          { rarity: "Illustration Rare", card_count: 516 },
          { rarity: "Special Illustration Rare", card_count: 229 },
          { rarity: "Secret Rare", card_count: 601 },
        ],
        error: null,
      });
    }
    if (name === "list_distinct_pokemon_card_sets_for_series_group") {
      return Promise.resolve({
        data: [{ card_set: "ME05: Pitch Black", sort_newest: "2026-07-17" }],
        error: null,
      });
    }
    return Promise.resolve({ data: null, error: null });
  });

  mockFrom.mockImplementation((table: string) => {
    if (table === "dashboard_hot_movers") {
      return {
        select: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: [], error: null }),
      };
    }
    if (table === "dashboard_hot_sealed_movers") {
      return {
        select: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: [], error: null }),
      };
    }
    if (table === "market_sold_comps") {
      return {
        select: vi.fn().mockReturnThis(),
        in: vi.fn().mockResolvedValue({ data: [], error: null }),
      };
    }
    if (table === "pokemon_card_images_with_market_activity") {
      const chain = {
        select: vi.fn().mockReturnThis(),
        not: vi.fn().mockReturnThis(),
        neq: vi.fn().mockReturnThis(),
        or: vi.fn().mockReturnThis(),
        ilike: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        range: vi.fn().mockResolvedValue({ data: [], error: null, count: 0 }),
      };
      return chain;
    }
    if (table === "user_collection_cards") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              range: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        }),
      };
    }
    return {
      select: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
  });
});

function harness(ui: ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe("PokemonDashboard", () => {
  it("does not keep an indefinite Loading catalog banner after grid resolves", async () => {
    const session = {
      user: { id: "u1", email: "a@b.com" },
    } as Session;

    render(
      harness(
        <PokemonDashboard
          session={session}
          theme="light"
          setTheme={() => {}}
          onSignOut={() => {}}
        />,
      ),
    );

    await waitFor(() => {
      expect(screen.queryByText(/Loading catalog…/)).not.toBeInTheDocument();
    });
  });

  it("renders the catalog for a logged-out visitor (public browsing)", async () => {
    render(
      harness(
        <PokemonDashboard
          session={null}
          theme="light"
          setTheme={() => {}}
          onSignOut={() => {}}
        />,
      ),
    );

    // No crash, catalog chrome renders, and data queries resolve.
    await waitFor(() => {
      expect(screen.queryByText(/Loading catalog…/)).not.toBeInTheDocument();
    });
    // Sign-in / account controls now live in the global SiteHeader (mounted by
    // App), not in the dashboard body.
    expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument();
    // Import CSV stays visible; clicking it while logged out opens the
    // anchored sign-in prompt (no modal, no navigation).
    fireEvent.click(screen.getByRole("button", { name: "Import CSV" }));
    const prompt = await screen.findByRole("dialog", { name: "Sign in required" });
    expect(prompt).toHaveTextContent("Sign in to import a collection CSV.");
    expect(screen.getByRole("link", { name: "Sign in →" })).toHaveAttribute(
      "href",
      "/auth",
    );
    expect(screen.queryByText(/Import collection from CSV/)).not.toBeInTheDocument();
  });

  it("splits the series filter into a Series dropdown and a promos dropdown", async () => {
    render(
      harness(
        <PokemonDashboard
          session={null}
          theme="light"
          setTheme={() => {}}
          onSignOut={() => {}}
        />,
      ),
    );

    const main = (await screen.findByLabelText("Series")) as HTMLSelectElement;
    const secondary = screen.getByLabelText("Promos and specials") as HTMLSelectElement;

    const optionText = (el: HTMLSelectElement) =>
      Array.from(el.options).map((o) => o.textContent);
    expect(optionText(main)).toEqual(["Select a series", "Mega Evolution", "Sun & Moon"]);
    expect(optionText(secondary)).toEqual(["Select a collection", "Burger King Promos"]);
    // Promo collections are gone from the main list — the whole point of the
    // split, since their release date is perpetually today and they sorted top.
    expect(optionText(main)).not.toContain("Burger King Promos");
  });

  it("keeps one active pick across the two dropdowns", async () => {
    render(
      harness(
        <PokemonDashboard
          session={null}
          theme="light"
          setTheme={() => {}}
          onSignOut={() => {}}
        />,
      ),
    );

    const main = (await screen.findByLabelText("Series")) as HTMLSelectElement;
    const secondary = screen.getByLabelText("Promos and specials") as HTMLSelectElement;

    // The cold-load default lands on the newest main group.
    await waitFor(() => expect(main.value).toBe("me"));
    expect(secondary.value).toBe("");

    fireEvent.change(secondary, { target: { value: "burger-king-promos" } });
    await waitFor(() => expect(secondary.value).toBe("burger-king-promos"));
    expect(main.value).toBe("");

    fireEvent.change(main, { target: { value: "sm" } });
    await waitFor(() => expect(main.value).toBe("sm"));
    expect(secondary.value).toBe("");
  });

  it("switches to the relevance sort when a search is entered, and back when cleared", async () => {
    // The layer the 2026-07-30 browser pass caught: the grid lands on
    // price_high and preserves it while typing, so the omnibox has to select
    // the relevance sort itself. The query-side unit tests all passed while
    // this was broken, because they built filters from the empty-filter
    // default rather than from what the dashboard actually holds.
    render(
      harness(
        <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
      ),
    );

    const search = (await screen.findByPlaceholderText(/Name or number/i)) as HTMLInputElement;

    fireEvent.change(search, { target: { value: "Charizard" } });
    await waitFor(() =>
      expect(screen.getByText("best match — newest set first")).toBeInTheDocument(),
    );

    // A mid-query keystroke must not re-stomp the sort back to relevance if the
    // user changed it — only the empty↔non-empty transition moves it.
    fireEvent.change(search, { target: { value: "" } });
    await waitFor(() =>
      expect(screen.queryByText("best match — newest set first")).not.toBeInTheDocument(),
    );
  });

  it("echoes how the omnibox parsed a query", async () => {
    render(
      harness(
        <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
      ),
    );

    const search = (await screen.findByPlaceholderText(/Name or number/i)) as HTMLInputElement;
    fireEvent.change(search, { target: { value: "Charizard 199/165" } });

    await waitFor(() =>
      expect(screen.getByText("Searching “Charizard”, card 199/165")).toBeInTheDocument(),
    );

    // A plain name has nothing to explain, so no hint is shown.
    fireEvent.change(search, { target: { value: "Charizard" } });
    await waitFor(() => expect(screen.queryByText(/^Searching/)).not.toBeInTheDocument());
  });

  it("renders a collection stepper on grid tiles", async () => {
    const cardRow = {
      id: "card-1",
      tcgplayer_product_id: 1,
      tcgplayer_price_cents: 250,
      tcgplayer_prices_by_finish: {
        Normal: { market_cents: 250, low_cents: 200, high_cents: 300, direct_cents: 240 },
      },
      name: "Charizard",
      image_url: null,
      holo_image_url: null,
      reverse_holo_image_url: null,
      series: "Base Set Series",
      card_set: "Base Set",
      details: null,
      rarity: "Rare Holo",
      artist: null,
      card_number: "4/102",
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-01T00:00:00Z",
      last_sold_comp_at: null,
      tcgplayer_delta_normal_cents: null,
      tcgplayer_delta_holo_cents: null,
      tcgplayer_delta_reverse_holo_cents: null,
    };
    mockFrom.mockImplementation((table: string) => {
      if (table === "dashboard_hot_movers") {
        return {
          select: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
      }
      if (table === "dashboard_hot_sealed_movers") {
        return {
          select: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
      }
      if (table === "market_sold_comps") {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
      }
      if (table === "pokemon_card_images_with_market_activity") {
        return {
          select: vi.fn().mockReturnThis(),
          not: vi.fn().mockReturnThis(),
          neq: vi.fn().mockReturnThis(),
          ilike: vi.fn().mockReturnThis(),
          filter: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          range: vi.fn().mockResolvedValue({ data: [cardRow], error: null, count: 1 }),
        };
      }
      if (table === "user_collection_cards") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
                range: vi.fn().mockResolvedValue({
                  data: [
                    { pokemon_card_image_id: "card-1", card_type: "Normal", quantity: 3 },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      return { select: vi.fn().mockResolvedValue({ data: [], error: null }) };
    });

    const session = { user: { id: "u1", email: "a@b.com" } } as Session;
    render(
      harness(
        <PokemonDashboard
          session={session}
          theme="light"
          setTheme={() => {}}
          onSignOut={() => {}}
        />,
      ),
    );

    await waitFor(() => {
      expect(screen.getByText("Charizard")).toBeInTheDocument();
    });
    // Grid tiles use the stepper's `inlineButtons` mode since 2026-07-23
    // (f50a224) — a plain − / count / + row, no "Quick Add" button or dropdown.
    expect(screen.queryByRole("button", { name: /Quick Add/ })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add one Charizard Normal to collection" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove one Charizard Normal from collection" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("3");
    });
  });

  it("gives singles the same Reset all filters & sort button as sealed, not a Clear", async () => {
    const session = { user: { id: "u1", email: "a@b.com" } } as Session;
    render(
      harness(
        <PokemonDashboard
          session={session}
          theme="light"
          setTheme={() => {}}
          onSignOut={() => {}}
        />,
      ),
    );

    const reset = await screen.findByRole("button", { name: /Reset all filters/ });
    expect(reset).toBeInTheDocument();
    // The old control promised less than it did — it sat among the dropdowns
    // but reset the sort as well.
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
    // Nothing touched yet: the singles grid OPENS narrowed to the newest
    // series+set, so a reset button that measured "any filter set" would badge
    // a pristine load. It measures distance from the default view instead.
    expect(reset).toBeDisabled();

    // Typing a name is one filter away from the default view, so the button
    // wakes up and says how far from default the grid is.
    fireEvent.change(screen.getByPlaceholderText(/Charizard/i), {
      target: { value: "Pikachu" },
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Reset all filters/ })).not.toBeDisabled();
    });
  });

  it("hides Home-only surfaces and reuses the filter toolbar when scoped to a set (drill-in props)", async () => {
    render(
      harness(
        <PokemonDashboard
          session={null}
          theme="light"
          setTheme={() => {}}
          onSignOut={() => {}}
          showHot24={false}
          showCollectionQuickView={false}
          showIntro={false}
          initialCardSet={{ series: "me", card_set: "ME05: Pitch Black", mode: "singles" }}
        />,
      ),
    );

    await waitFor(() => {
      expect(screen.queryByText(/Loading catalog…/)).not.toBeInTheDocument();
    });
    // Intro (Import CSV) is off for the drill-in.
    expect(screen.queryByRole("button", { name: "Import CSV" })).not.toBeInTheDocument();
    // Hot 24 is off.
    expect(screen.queryByText("Hot 24")).not.toBeInTheDocument();
    // The full filter toolbar still renders unchanged (Regression Guard: the
    // whole PokemonDashboard grid is reused, not a stripped copy).
    expect(await screen.findByLabelText("Series")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Name or number/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Reset all filters/ })).toBeInTheDocument();
  });

  it("sorts sealed products by release date by default and offers no name sort", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "pokemon_sealed_products_browse") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          range: vi.fn().mockResolvedValue({ data: [], error: null, count: 0 }),
        };
      }
      return { select: vi.fn().mockResolvedValue({ data: [], error: null }) };
    });

    // The in-page mode toggle is gone; opening in sealed mode is now driven
    // by the sticky header's Cards/Sealed switch (useDomain), read from this
    // localStorage key on mount.
    localStorage.setItem("listing-admin-domain", "sealed");

    const session = { user: { id: "u1", email: "a@b.com" } } as Session;
    render(
      harness(
        <PokemonDashboard
          session={session}
          theme="light"
          setTheme={() => {}}
          onSignOut={() => {}}
        />,
      ),
    );

    // Release is the active sort with no interaction — descending, so a
    // just-released set leads the grid.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Release ↓" })).toBeInTheDocument();
    });
    // The sort caption lives on the grid's count row, which only paints once
    // the async sealed-grid query resolves — so it can lag the toolbar chip
    // above. findText waits for it instead of racing the fetch (a sync getByText
    // here passes locally but loses the race on slower CI runners).
    expect(await screen.findByText("release newest → oldest")).toBeInTheDocument();
    // Sealed names lead with their set, so alphabetical is a fake grouping —
    // the chip is gone, and so is the sort value behind it.
    expect(screen.queryByRole("button", { name: /^Name/ })).not.toBeInTheDocument();
  });

  it("renders the All Sealed Products section with no sold-comp row", async () => {
    const sealedRow = {
      id: "sealed-1",
      tcgplayer_product_id: 2,
      tcgplayer_price_cents: 9999,
      tcgplayer_prices_by_finish: {
        Normal: { market_cents: 9999, low_cents: 8000, high_cents: 11000, direct_cents: 9500 },
      },
      name: "Scarlet & Violet Booster Box",
      image_url: null,
      series: "Scarlet & Violet Series",
      card_set: "Scarlet & Violet",
      rarity: null,
      card_number: null,
      updated_at: "2024-01-01T00:00:00Z",
    };
    mockFrom.mockImplementation((table: string) => {
      if (table === "pokemon_sealed_products_browse") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          range: vi.fn().mockResolvedValue({ data: [sealedRow], error: null, count: 1 }),
        };
      }
      if (table === "dashboard_hot_movers") {
        return {
          select: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
      }
      if (table === "market_sold_comps") {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
      }
      if (table === "pokemon_card_images_with_market_activity") {
        return {
          select: vi.fn().mockReturnThis(),
          not: vi.fn().mockReturnThis(),
          neq: vi.fn().mockReturnThis(),
          or: vi.fn().mockReturnThis(),
          ilike: vi.fn().mockReturnThis(),
          filter: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          range: vi.fn().mockResolvedValue({ data: [], error: null, count: 0 }),
        };
      }
      if (table === "user_collection_cards") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
                range: vi.fn().mockResolvedValue({ data: [], error: null }),
              }),
            }),
          }),
        };
      }
      return { select: vi.fn().mockResolvedValue({ data: [], error: null }) };
    });

    // The sealed grid only renders in sealed catalogMode, now sourced from
    // the sticky header's Cards/Sealed switch (useDomain) rather than an
    // in-page toggle.
    localStorage.setItem("listing-admin-domain", "sealed");

    const session = { user: { id: "u1", email: "a@b.com" } } as Session;
    render(
      harness(
        <PokemonDashboard
          session={session}
          theme="light"
          setTheme={() => {}}
          onSignOut={() => {}}
        />,
      ),
    );

    expect(screen.getAllByRole("button", { name: "All" }).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(screen.getByText("Scarlet & Violet Booster Box")).toBeInTheDocument();
    });
    expect(screen.queryByText(/last sold/)).not.toBeInTheDocument();
    // Inline − / + stepper (f50a224); sealed tiles label the row "Qty" and use
    // the product name alone as the finish label.
    expect(screen.queryByRole("button", { name: /Quick Add/ })).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("Add one Scarlet & Violet Booster Box to collection"),
    ).toBeInTheDocument();
  });

  // ── Typo correction (fuzzy search phase 2) ────────────────────────────────
  // The component layer is where the real hazard lives: the correction is
  // auto-applied and re-runs the grid, so a naive "suggest while the result is
  // empty" gate oscillates forever. These cases pin the latch.
  describe("typo correction fallback", () => {
    // A grid mock that answers by what was actually searched for: rows for a
    // pattern containing "charizard", nothing for anything else. Records every
    // name filter it was asked for — INCLUDING the operator, so the ladder's
    // tier is visible (tier 0 is an `ilike` contains pattern, tiers 1-2 are
    // `imatch` word-boundary regexes) and a re-query loop is countable.
    function installGridMock(
      gridCalls: string[][],
      hitWhen: (patterns: string[]) => boolean = (patterns) =>
        patterns.some((pat) => pat.includes("charizard")),
    ) {
      const CARD_ROW = {
        id: "card-1",
        tcgplayer_product_id: 1,
        tcgplayer_price_cents: 1234,
        tcgplayer_prices_by_finish: null,
        name: "Charizard",
        image_url: null,
        holo_image_url: null,
        reverse_holo_image_url: null,
        series: "ME",
        card_set: "ME05: Pitch Black",
        details: null,
        rarity: "Rare",
        artist: null,
        card_number: "4/102",
        created_at: null,
        updated_at: null,
        last_market_comp_at: null,
        last_sold_comp_at: null,
        card_number_sort_primary: 4,
        card_number_sort_secondary: 102,
        set_release_date: "2026-07-17",
      };
      const previous = mockFrom.getMockImplementation()!;
      mockFrom.mockImplementation((table: string) => {
        if (table !== "pokemon_card_images_with_market_activity") return previous(table);
        const patterns: string[] = [];
        const chain: Record<string, unknown> = {};
        const passthrough = () => chain;
        Object.assign(chain, {
          select: vi.fn(passthrough),
          not: vi.fn(passthrough),
          neq: vi.fn(passthrough),
          or: vi.fn(passthrough),
          eq: vi.fn(passthrough),
          order: vi.fn(passthrough),
          ilike: vi.fn((col: string, val: string) => {
            // Tier 0. `card_number` also goes through ilike — only the name
            // column is the ladder's business.
            if (col === "name") patterns.push(`ilike:${val}`);
            return chain;
          }),
          filter: vi.fn((col: string, op: string, val: string) => {
            if (col === "name") patterns.push(`${op}:${val}`);
            return chain;
          }),
          range: vi.fn(() => {
            gridCalls.push([...patterns]);
            // Default: the catalog name is "Charizard", so the typed
            // `%charizrd%` matches nothing and the corrected one does.
            const hit = hitWhen(patterns);
            return Promise.resolve({
              data: hit ? [CARD_ROW] : [],
              error: null,
              count: hit ? 1 : 0,
            });
          }),
        });
        return chain;
      });
    }

    function installSuggestionRpc(calls: { count: number }) {
      const previous = mockRpc.getMockImplementation()!;
      mockRpc.mockImplementation((name: string, args: unknown) => {
        if (name === "suggest_search_tokens") {
          calls.count += 1;
          return Promise.resolve({
            data: [{ original: "charizrd", suggestion: "charizard" }],
            error: null,
          });
        }
        return previous(name, args);
      });
    }

    it("auto-applies the correction, says so, and undoes back to the typed term", async () => {
      const gridCalls: string[][] = [];
      const suggestCalls = { count: 0 };
      installGridMock(gridCalls);
      installSuggestionRpc(suggestCalls);

      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );

      const search = (await screen.findByPlaceholderText(/Name or number/i)) as HTMLInputElement;
      fireEvent.change(search, { target: { value: "charizrd" } });

      // The correction is applied AND disclosed — silently rewriting a query is
      // forbidden here (see describeCardSearch's note).
      const notice = await screen.findByText(/Showing results for/, undefined, { timeout: 3000 });
      expect(notice).toHaveTextContent("charizard");
      // The grid re-ran on the corrected spelling.
      await waitFor(() =>
        expect(gridCalls.some((pats) => pats.some((p) => p.includes("charizard")))).toBe(true),
      );
      // The input still holds what the user typed — this is a disclosure, not
      // an edit of their text.
      expect(search.value).toBe("charizrd");

      // Undo pins the typed term verbatim and stops correcting it.
      const gridCallsBefore = gridCalls.length;
      fireEvent.click(screen.getByRole("button", { name: /Search instead for/ }));
      await waitFor(() =>
        expect(screen.queryByText(/Showing results for/)).not.toBeInTheDocument(),
      );
      // And it STAYS gone: the strict term is empty again, which is exactly the
      // state that triggered the correction the first time.
      const suggestCallsAfterUndo = suggestCalls.count;
      await new Promise((r) => setTimeout(r, 600));
      expect(screen.queryByText(/Showing results for/)).not.toBeInTheDocument();
      expect(suggestCalls.count).toBe(suggestCallsAfterUndo);
      // A couple of re-queries settling is fine; an oscillation is not.
      expect(gridCalls.length - gridCallsBefore).toBeLessThan(4);
    });

    it("does not oscillate: the latch survives a non-zero corrected result", async () => {
      // THE loop this design exists to prevent — gate the suggestion on "the
      // current result is empty" and it goes: 0 rows → correct → non-zero →
      // withdraw → 0 rows → … forever.
      const gridCalls: string[][] = [];
      const suggestCalls = { count: 0 };
      installGridMock(gridCalls);
      installSuggestionRpc(suggestCalls);

      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );

      const search = (await screen.findByPlaceholderText(/Name or number/i)) as HTMLInputElement;
      fireEvent.change(search, { target: { value: "charizrd" } });
      await screen.findByText(/Showing results for/, undefined, { timeout: 3000 });

      const settled = gridCalls.length;
      await new Promise((r) => setTimeout(r, 800));
      // Bounded, not unbounded: a loop would add a fetch every render cycle.
      expect(gridCalls.length - settled).toBeLessThanOrEqual(1);
      expect(suggestCalls.count).toBe(1);
      expect(screen.getByText(/Showing results for/)).toBeInTheDocument();
    });

    it("fires exactly ONE query, at tier 0, for a term that matches as a phrase", async () => {
      // The cost check. Escalation buys recall for searches that currently
      // return nothing; it must cost a working search NOTHING — no extra round
      // trip, and the old `ilike '%term%'` filter, byte for byte.
      const gridCalls: string[][] = [];
      const suggestCalls = { count: 0 };
      installGridMock(gridCalls);
      installSuggestionRpc(suggestCalls);

      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );

      const search = (await screen.findByPlaceholderText(/Name or number/i)) as HTMLInputElement;
      fireEvent.change(search, { target: { value: "charizard" } });

      await waitFor(
        () => expect(gridCalls.some((pats) => pats.length > 0)).toBe(true),
        { timeout: 3000 },
      );
      await new Promise((r) => setTimeout(r, 600));

      const named = gridCalls.filter((pats) => pats.length > 0);
      expect(named).toHaveLength(1);
      expect(named[0]).toEqual(["ilike:%charizard%"]);
      // No word-boundary rung was ever probed, and no correction was asked for.
      expect(named.flat().some((p) => p.startsWith("imatch:"))).toBe(false);
      expect(suggestCalls.count).toBe(0);
    });

    it("climbs to the word-boundary rungs only when the phrase finds nothing", async () => {
      // "mr mime" against a catalog that spells it "Mr. Mime": the phrase rung
      // is empty, the whole-word rung is not. Tier 3 must never be reached.
      const gridCalls: string[][] = [];
      const suggestCalls = { count: 0 };
      installGridMock(gridCalls, (pats) => pats.some((p) => p.startsWith("imatch:")));
      installSuggestionRpc(suggestCalls);

      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );

      const search = (await screen.findByPlaceholderText(/Name or number/i)) as HTMLInputElement;
      fireEvent.change(search, { target: { value: "mr mime" } });

      await waitFor(
        () => expect(gridCalls.some((pats) => pats.some((p) => p.startsWith("imatch:")))).toBe(true),
        { timeout: 3000 },
      );
      await new Promise((r) => setTimeout(r, 600));

      const named = gridCalls.filter((pats) => pats.length > 0);
      // Rung 0 first, then rung 1 — and it STOPS there.
      expect(named[0]).toEqual(["ilike:%mr mime%"]);
      expect(named[1]).toEqual(["imatch:\\ymr\\y", "imatch:\\ymime\\y"]);
      expect(named).toHaveLength(2);

      // The resolved rung must STAY resolved. A tier that dropped back on a
      // non-empty result would oscillate 1 -> 0 -> 1 forever, and counting
      // fetches cannot see it: TanStack serves tier 0's cached empty answer
      // without another request. What the user WOULD see is the grid flicking
      // between "no results" and results, so that is what this samples.
      for (let i = 0; i < 8; i++) {
        expect(screen.queryByText("Charizard")).toBeInTheDocument();
        await new Promise((r) => setTimeout(r, 50));
      }
      // Rescued by relaxation, not by correction: no suggestion, no notice…
      expect(suggestCalls.count).toBe(0);
      expect(screen.queryByText(/Showing results for/)).not.toBeInTheDocument();
      // …and NOT reported as a zero-result search, because it is not one.
      expect(mockRpc).not.toHaveBeenCalledWith(
        "log_zero_result_search",
        expect.anything(),
      );
    });

    it("closes the sealed-mode gap: the sealed grid gets the same ladder and correction", async () => {
      // Sealed was the one search surface with no ladder to hang tier 3 on
      // (flagged in phase 2). The dictionary is built from every
      // pokemon_card_images.name, singles AND sealed, so "surgng" is
      // correctable in either catalog.
      const sealedCalls: string[][] = [];
      const SEALED_ROW = {
        id: "sealed-1",
        tcgplayer_product_id: 2,
        tcgplayer_price_cents: 9999,
        tcgplayer_prices_by_finish: null,
        name: "Surging Sparks Booster Box",
        image_url: null,
        series: "Scarlet & Violet Series",
        card_set: "Surging Sparks",
        rarity: null,
        card_number: null,
        updated_at: "2024-01-01T00:00:00Z",
      };
      const previousFrom = mockFrom.getMockImplementation()!;
      mockFrom.mockImplementation((table: string) => {
        if (table !== "pokemon_sealed_products_browse") return previousFrom(table);
        const patterns: string[] = [];
        const chain: Record<string, unknown> = {};
        const passthrough = () => chain;
        Object.assign(chain, {
          select: vi.fn(passthrough),
          eq: vi.fn(passthrough),
          order: vi.fn(passthrough),
          ilike: vi.fn((col: string, val: string) => {
            if (col === "name") patterns.push(`ilike:${val}`);
            return chain;
          }),
          filter: vi.fn((col: string, op: string, val: string) => {
            if (col === "name") patterns.push(`${op}:${val}`);
            return chain;
          }),
          range: vi.fn(() => {
            sealedCalls.push([...patterns]);
            const hit = patterns.length > 0 && patterns.every((p) => p.includes("surging"));
            return Promise.resolve({ data: hit ? [SEALED_ROW] : [], error: null, count: hit ? 1 : 0 });
          }),
        });
        return chain;
      });
      const suggestCalls = { count: 0 };
      const previousRpc = mockRpc.getMockImplementation()!;
      mockRpc.mockImplementation((name: string, args: unknown) => {
        if (name === "suggest_search_tokens") {
          suggestCalls.count += 1;
          return Promise.resolve({
            data: [{ original: "surgng", suggestion: "surging" }],
            error: null,
          });
        }
        return previousRpc(name, args);
      });

      localStorage.setItem("listing-admin-domain", "sealed");
      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );

      const sealedSearch = await screen.findByPlaceholderText(/Search sealed products/i);
      fireEvent.change(sealedSearch, { target: { value: "surgng sparks" } });

      const notice = await screen.findByText(/Showing results for/, undefined, { timeout: 4000 });
      expect(notice).toHaveTextContent("surging sparks");
      // Three empty rungs on the typed term, then the corrected one.
      const named = sealedCalls.filter((pats) => pats.length > 0);
      expect(named[0]).toEqual(["ilike:%surgng sparks%"]);
      expect(named.at(-1)!.every((p) => p.includes("surging"))).toBe(true);
      expect(suggestCalls.count).toBe(1);
      await waitFor(() =>
        expect(screen.getByText("Surging Sparks Booster Box")).toBeInTheDocument(),
      );
    });

    it("expands a sealed abbreviation nothing else can reach (etb)", async () => {
      // THE case the whole feature was aimed at. Tiers 0-2 all miss, and the
      // dictionary correctly refuses to "correct" `etb` — it IS a real catalog
      // token. Only the curated alias table gets there.
      const sealedCalls: string[][] = [];
      const ETB_ROW = {
        id: "sealed-etb",
        tcgplayer_product_id: 7,
        tcgplayer_price_cents: 4999,
        tcgplayer_prices_by_finish: null,
        name: "Surging Sparks Elite Trainer Box",
        image_url: null,
        series: "Scarlet & Violet Series",
        card_set: "Surging Sparks",
        rarity: null,
        card_number: null,
        updated_at: "2024-01-01T00:00:00Z",
      };
      const previousFrom = mockFrom.getMockImplementation()!;
      mockFrom.mockImplementation((table: string) => {
        if (table === "card_search_alias") {
          return {
            select: vi.fn().mockResolvedValue({
              data: [{ alias: "etb", expansion: "elite trainer box" }],
              error: null,
            }),
          };
        }
        if (table !== "pokemon_sealed_products_browse") return previousFrom(table);
        const patterns: string[] = [];
        const chain: Record<string, unknown> = {};
        const passthrough = () => chain;
        Object.assign(chain, {
          select: vi.fn(passthrough),
          eq: vi.fn(passthrough),
          order: vi.fn(passthrough),
          ilike: vi.fn((col: string, val: string) => {
            if (col === "name") patterns.push(`ilike:${val}`);
            return chain;
          }),
          filter: vi.fn((col: string, op: string, val: string) => {
            if (col === "name") patterns.push(`${op}:${val}`);
            return chain;
          }),
          range: vi.fn(() => {
            sealedCalls.push([...patterns]);
            // Only the expanded wording matches the product name.
            const hit = patterns.some((p) => p.includes("elite"));
            return Promise.resolve({ data: hit ? [ETB_ROW] : [], error: null, count: hit ? 1 : 0 });
          }),
        });
        return chain;
      });
      // The dictionary has nothing to offer: `etb` is a real token.
      const previousRpc = mockRpc.getMockImplementation()!;
      mockRpc.mockImplementation((name: string, args: unknown) =>
        name === "suggest_search_tokens"
          ? Promise.resolve({ data: [], error: null })
          : previousRpc(name, args),
      );

      localStorage.setItem("listing-admin-domain", "sealed");
      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );

      const sealedSearch = await screen.findByPlaceholderText(/Search sealed products/i);
      fireEvent.change(sealedSearch, { target: { value: "surging sparks etb" } });

      const notice = await screen.findByText(/Showing results for/, undefined, { timeout: 4000 });
      expect(notice).toHaveTextContent("surging sparks elite trainer box");
      // The rewrite is disclosed and reversible — never silent.
      expect(
        screen.getByRole("button", { name: /Search instead for/ }),
      ).toHaveTextContent("surging sparks etb");
      await waitFor(() =>
        expect(screen.getByText("Surging Sparks Elite Trainer Box")).toBeInTheDocument(),
      );
      // Three empty rungs on the typed term first — the expansion is a RESCUE,
      // not a pre-pass, so a query that works never sees it.
      const named = sealedCalls.filter((pats) => pats.length > 0);
      expect(named[0]).toEqual(["ilike:%surging sparks etb%"]);
      expect(named.slice(0, 3).every((pats) => pats.every((p) => !p.includes("elite")))).toBe(true);
      expect(named.at(-1)!.some((p) => p.includes("elite"))).toBe(true);
    });

    it("never corrects a term that already returns rows", async () => {
      const gridCalls: string[][] = [];
      const suggestCalls = { count: 0 };
      installGridMock(gridCalls);
      installSuggestionRpc(suggestCalls);

      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );

      const search = (await screen.findByPlaceholderText(/Name or number/i)) as HTMLInputElement;
      fireEvent.change(search, { target: { value: "charizard" } });

      await waitFor(() => expect(gridCalls.length).toBeGreaterThan(0), { timeout: 3000 });
      await new Promise((r) => setTimeout(r, 600));
      // The whole discipline: a query that works today is never widened.
      expect(suggestCalls.count).toBe(0);
      expect(screen.queryByText(/Showing results for/)).not.toBeInTheDocument();
    });
  });

  /**
   * ── RARITY FILTER + ROUTING (phase 5) ───────────────────────────────────
   *
   * `charizard illustration rare` used to return zero rows at every rung,
   * because rarity is a COLUMN and never a word in a card NAME. The rescue now
   * routes those words to that column instead of dropping them.
   *
   * The regression that matters most here is the second test: rarity words are
   * REAL CARD NAMES (58 "Rare Candy" cards, rarity Uncommon/None), and the
   * thing that keeps routing away from them is the LADDER, not the matcher.
   */
  describe("rarity filter and routing", () => {
    type RarityGridCall = { names: string[]; rarity: string[] | null };

    // Like installGridMock above, but it also records the `.in('rarity', …)`
    // filter — which is the whole point of this block.
    function installRarityGridMock(
      calls: RarityGridCall[],
      hit: (call: RarityGridCall) => boolean,
    ) {
      const CARD_ROW = {
        id: "card-ir",
        tcgplayer_product_id: 9,
        tcgplayer_price_cents: 4242,
        tcgplayer_prices_by_finish: null,
        name: "Charizard ex",
        image_url: null,
        holo_image_url: null,
        reverse_holo_image_url: null,
        series: "ME",
        card_set: "ME05: Pitch Black",
        details: null,
        rarity: "Illustration Rare",
        artist: null,
        card_number: "199/165",
        created_at: null,
        updated_at: null,
        last_market_comp_at: null,
        last_sold_comp_at: null,
        card_number_sort_primary: 199,
        card_number_sort_secondary: 165,
        set_release_date: "2026-07-17",
      };
      const previous = mockFrom.getMockImplementation()!;
      mockFrom.mockImplementation((table: string) => {
        if (table !== "pokemon_card_images_with_market_activity") return previous(table);
        const call: RarityGridCall = { names: [], rarity: null };
        const chain: Record<string, unknown> = {};
        const passthrough = () => chain;
        Object.assign(chain, {
          select: vi.fn(passthrough),
          not: vi.fn(passthrough),
          neq: vi.fn(passthrough),
          or: vi.fn(passthrough),
          eq: vi.fn(passthrough),
          order: vi.fn(passthrough),
          in: vi.fn((col: string, vals: string[]) => {
            if (col === "rarity") call.rarity = vals;
            return chain;
          }),
          ilike: vi.fn((col: string, val: string) => {
            if (col === "name") call.names.push(`ilike:${val}`);
            return chain;
          }),
          filter: vi.fn((col: string, op: string, val: string) => {
            if (col === "name") call.names.push(`${op}:${val}`);
            return chain;
          }),
          range: vi.fn(() => {
            calls.push({ names: [...call.names], rarity: call.rarity });
            const ok = hit(call);
            return Promise.resolve({ data: ok ? [CARD_ROW] : [], error: null, count: ok ? 1 : 0 });
          }),
        });
        return chain;
      });
    }

    it("THE ACCEPTANCE CASE: routes `illustration rare` to the rarity column and says so", async () => {
      const calls: RarityGridCall[] = [];
      // Exactly the real catalog's answer: nothing matches those words in a
      // NAME at any rung; the 4 rows exist only once rarity is a filter.
      installRarityGridMock(calls, (c) => c.rarity !== null && c.names.length > 0);

      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );
      const search = (await screen.findByPlaceholderText(/Name or number/i)) as HTMLInputElement;
      fireEvent.change(search, { target: { value: "charizard illustration rare" } });

      const notice = await screen.findByText(/Showing results for/, undefined, { timeout: 4000 });
      // Auto-applied AND disclosed, including WHICH rarities — the same
      // non-silent rule every other rescue follows.
      expect(notice).toHaveTextContent("charizard");
      expect(notice).toHaveTextContent("Illustration Rare, Special Illustration Rare");
      // And the operator's explicit requirement, visible in the query itself.
      const routed = calls.find((c) => c.rarity !== null)!;
      expect(routed.rarity).toEqual(["Illustration Rare", "Special Illustration Rare"]);
      expect(routed.names).toEqual(["ilike:%charizard%"]);
      // The input still holds what the user typed.
      expect(search.value).toBe("charizard illustration rare");
    });

    it("⚠️ never routes a query that already works — `rare candy` stays at tier 0", async () => {
      // 58 real cards are NAMED "Rare Candy" and their rarity is Uncommon/None,
      // so routing `rare` there would return zero. The ladder is what prevents
      // it: tier 0 matches, so the rescue never runs at all.
      const calls: RarityGridCall[] = [];
      installRarityGridMock(calls, (c) => c.names.some((n) => n.includes("rare candy")));

      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );
      const search = await screen.findByPlaceholderText(/Name or number/i);
      fireEvent.change(search, { target: { value: "rare candy" } });

      await waitFor(
        () => expect(calls.some((c) => c.names.length > 0)).toBe(true),
        { timeout: 3000 },
      );
      await new Promise((r) => setTimeout(r, 700));
      const named = calls.filter((c) => c.names.length > 0);
      // ONE query, at tier 0 (an `ilike` phrase), with NO rarity filter.
      expect(named).toHaveLength(1);
      expect(named[0].names).toEqual(["ilike:%rare candy%"]);
      expect(named[0].rarity).toBeNull();
      expect(screen.queryByText(/Showing results for/)).not.toBeInTheDocument();
    });

    it("filters by the Rarity dropdown independently of the search box", async () => {
      const calls: RarityGridCall[] = [];
      installRarityGridMock(calls, () => true);

      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );
      const select = (await screen.findByLabelText("Rarity")) as HTMLSelectElement;
      // Options come from list_pokemon_card_rarities(), with their counts.
      expect(select).toHaveTextContent("Illustration Rare (516)");
      fireEvent.change(select, { target: { value: "Illustration Rare" } });

      await waitFor(
        () => expect(calls.some((c) => c.rarity !== null)).toBe(true),
        { timeout: 3000 },
      );
      const picked = calls.find((c) => c.rarity !== null)!;
      expect(picked.rarity).toEqual(["Illustration Rare"]);
      // No search term was typed, so no name filter rides along.
      expect(picked.names).toEqual([]);
      // It counts as an active filter, so Reset offers to undo it.
      expect(screen.getByRole("button", { name: /Reset all filters/i })).toBeEnabled();
    });

    it("never routes in sealed mode — sealed rarity is blank / Code Card / Promo", async () => {
      const sealedCalls: { names: string[]; rarity: string[] | null }[] = [];
      const previousFrom = mockFrom.getMockImplementation()!;
      mockFrom.mockImplementation((table: string) => {
        if (table !== "pokemon_sealed_products_browse") return previousFrom(table);
        const call = { names: [] as string[], rarity: null as string[] | null };
        const chain: Record<string, unknown> = {};
        const passthrough = () => chain;
        Object.assign(chain, {
          select: vi.fn(passthrough),
          eq: vi.fn(passthrough),
          order: vi.fn(passthrough),
          in: vi.fn((col: string, vals: string[]) => {
            if (col === "rarity") call.rarity = vals;
            return chain;
          }),
          ilike: vi.fn((col: string, val: string) => {
            if (col === "name") call.names.push(`ilike:${val}`);
            return chain;
          }),
          filter: vi.fn((col: string, op: string, val: string) => {
            if (col === "name") call.names.push(`${op}:${val}`);
            return chain;
          }),
          range: vi.fn(() => {
            sealedCalls.push({ names: [...call.names], rarity: call.rarity });
            return Promise.resolve({ data: [], error: null, count: 0 });
          }),
        });
        return chain;
      });

      localStorage.setItem("listing-admin-domain", "sealed");
      render(
        harness(
          <PokemonDashboard session={null} theme="light" setTheme={() => {}} onSignOut={() => {}} />,
        ),
      );
      const sealedSearch = await screen.findByPlaceholderText(/Search sealed products/i);
      fireEvent.change(sealedSearch, { target: { value: "illustration rare" } });

      await waitFor(
        () => expect(sealedCalls.some((c) => c.names.length > 0)).toBe(true),
        { timeout: 3000 },
      );
      await new Promise((r) => setTimeout(r, 800));
      // Every rung was tried and every one stayed a NAME search: sealed rows
      // carry blank / "Code Card" / "Promo" rarity, so routing would be a
      // guaranteed zero.
      expect(sealedCalls.every((c) => c.rarity === null)).toBe(true);
      expect(screen.queryByLabelText("Rarity")).not.toBeInTheDocument();
    });
  });
});
