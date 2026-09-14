import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PublicBinderPage from "./PublicBinderPage";

/**
 * PublicBinderPage (D11): an archived-but-public binder must NOT leak its
 * holdings. The fetch excludes archived rows server-side (`.is("archived_at",
 * null)`), so an archived binder falls through to the generic unavailable
 * state exactly like a private/missing one.
 */

const isCalls: Array<[string, unknown]> = [];
const mockFrom = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: { from: (...a: unknown[]) => mockFrom(...a) },
}));

type Result = { data: unknown; error: unknown };

/** A chainable Supabase-query stub that resolves at .maybeSingle()/.in()/.gt(). */
function makeBuilder(opts: {
  maybeSingle?: Result;
  gt?: Result;
  inResult?: Result;
}) {
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  builder.select = chain;
  builder.eq = chain;
  builder.is = (col: string, val: unknown) => {
    isCalls.push([col, val]);
    return builder;
  };
  builder.gt = () => Promise.resolve(opts.gt ?? { data: [], error: null });
  builder.in = () => Promise.resolve(opts.inResult ?? { data: [], error: null });
  builder.maybeSingle = () =>
    Promise.resolve(opts.maybeSingle ?? { data: null, error: null });
  return builder;
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/b/tok-123"]}>
        <Routes>
          <Route path="/b/:token" element={<PublicBinderPage session={null} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  isCalls.length = 0;
  mockFrom.mockReset();
});

describe("PublicBinderPage", () => {
  it("filters archived binders out of the fetch and shows the unavailable state", async () => {
    // The header query is the only one that runs — because the archived row is
    // excluded, maybeSingle resolves null and the holdings query never enables.
    mockFrom.mockImplementation((table: string) => {
      if (table === "user_collections") {
        return makeBuilder({ maybeSingle: { data: null, error: null } });
      }
      throw new Error(`unexpected table queried for an archived binder: ${table}`);
    });

    renderPage();

    expect(await screen.findByText("Binder not found")).toBeInTheDocument();
    // The fix: the fetch constrains archived_at IS NULL.
    expect(isCalls).toContainEqual(["archived_at", null]);
    // No holdings grid, no card rows are ever rendered.
    expect(document.querySelector(".cg-pub-binder-grid")).toBeNull();
    expect(screen.queryByText(/×/)).not.toBeInTheDocument();
  });

  it("still renders a live public binder's holdings", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "user_collections") {
        return makeBuilder({
          maybeSingle: {
            data: {
              id: "col-1",
              name: "Trade Binder",
              visibility: "public",
              user_id: "owner-1",
            },
            error: null,
          },
        });
      }
      if (table === "user_collection_cards") {
        return makeBuilder({
          gt: {
            data: [
              { pokemon_card_image_id: "card-1", card_type: "Holo", quantity: 2 },
            ],
            error: null,
          },
        });
      }
      if (table === "pokemon_card_images") {
        return makeBuilder({
          inResult: {
            data: [
              {
                id: "card-1",
                name: "Pikachu",
                card_number: "58/102",
                card_set: "Base Set",
                image_url: null,
                tcgplayer_price_cents: 500,
              },
            ],
            error: null,
          },
        });
      }
      throw new Error(`unexpected table: ${table}`);
    });

    renderPage();

    expect(await screen.findByText("Trade Binder")).toBeInTheDocument();
    expect(await screen.findByText("Pikachu")).toBeInTheDocument();
    expect(screen.getByText("×2")).toBeInTheDocument();
  });
});
