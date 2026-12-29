import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PublicBinderPage from "./PublicBinderPage";

/**
 * PublicBinderPage (D11): an archived-but-public binder must NOT leak its
 * holdings. The fetch excludes archived rows server-side (`.is("archived_at",
 * null)`), so an archived binder falls through to the generic unavailable
 * state exactly like a private/missing one.
 */

const isCalls: Array<[string, unknown]> = [];
/** .eq() calls, per table, so a test can pin WHICH filters a read applies —
 *  makeBuilder ignores filters when resolving, so asserting on the returned
 *  rows alone cannot catch a query that narrowed. */
const eqCalls: Array<[string, string, unknown]> = [];
const mockFrom = vi.fn();
const mockRpc = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (...a: unknown[]) => mockFrom(...a),
    rpc: (...a: unknown[]) => mockRpc(...a),
  },
}));

type Result = { data: unknown; error: unknown };

/** A chainable Supabase-query stub that resolves at .maybeSingle()/.in()/.range()/.order(). */
function makeBuilder(opts: {
  maybeSingle?: Result;
  gt?: Result;
  inResult?: Result;
  order?: Result;
  table?: string;
}) {
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  builder.select = chain;
  builder.eq = (col: string, val: unknown) => {
    eqCalls.push([opts.table ?? "?", col, val]);
    return builder;
  };
  builder.is = (col: string, val: unknown) => {
    isCalls.push([col, val]);
    return builder;
  };
  // Holdings: .gt().order().range(), paged.
  builder.gt = () => ({
    order: () => ({ range: () => Promise.resolve(opts.gt ?? { data: [], error: null }) }),
  });
  builder.in = () => Promise.resolve(opts.inResult ?? { data: [], error: null });
  // Awaitable for queries that END at .order() (useMyCollections), and
  // chainable for those that continue .order().limit().maybeSingle() (the
  // latest-join-request read). A plain promise breaks the second form.
  builder.order = () => {
    const p = Promise.resolve(opts.order ?? { data: [], error: null }) as Promise<Result> & {
      limit?: () => unknown;
    };
    p.limit = () => builder;
    return p;
  };
  builder.maybeSingle = () =>
    Promise.resolve(opts.maybeSingle ?? { data: null, error: null });
  return builder;
}

/** Minimal signed-in session for the request-flow tests. */
function fakeSession(userId: string): Session {
  return { user: { id: userId } } as unknown as Session;
}

const PUBLIC_BINDER = {
  id: "col-1",
  name: "Trade Binder",
  visibility: "public",
  user_id: "owner-2",
};

function renderSignedIn(userId: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/b/tok-123"]}>
        <Routes>
          <Route
            path="/b/:token"
            element={<PublicBinderPage session={fakeSession(userId)} />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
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
  eqCalls.length = 0;
  mockFrom.mockReset();
  mockRpc.mockReset();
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

    expect(await screen.findByText("We can’t find that binder")).toBeInTheDocument();
    // The fix: the fetch constrains archived_at IS NULL.
    expect(isCalls).toContainEqual(["archived_at", null]);
    // No holdings grid, no card rows are ever rendered.
    expect(document.querySelector(".cx-tile")).toBeNull();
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
      // Not blocked (20261066000000).
      if (table === "collection_join_request_blocks") {
        return makeBuilder({ maybeSingle: { data: null, error: null } });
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
                rarity: "Common",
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
    expect(screen.getByText("Holo")).toBeInTheDocument();
    expect(screen.getByText("$5.00")).toBeInTheDocument();
    expect(screen.getByText("2 cards, shared with you")).toBeInTheDocument();
    // Signed out, asking to join signs in first and comes back to this link.
    expect(screen.getByRole("link", { name: "Ask to join" })).toHaveAttribute(
      "href",
      `/auth?next=${encodeURIComponent("/b/tok-123")}`,
    );
    // What the owner paid lives in the lots table: this page must never ask for it.
    expect(mockFrom.mock.calls.map(([t]) => t)).not.toContain("user_collection_card_lots");
  });

  it("lets a signed-in non-member send a collaboration request (issue #57)", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "user_collections") {
        return makeBuilder({ maybeSingle: { data: PUBLIC_BINDER, error: null } });
      }
      // useMyCollections — not a member of anything.
      if (table === "collection_members") {
        return makeBuilder({ order: { data: [], error: null } });
      }
      // useMyJoinRequest — no pending request yet.
      if (table === "collection_join_requests") {
        return makeBuilder({ maybeSingle: { data: null, error: null } });
      }
      // Not blocked (20261066000000).
      if (table === "collection_join_request_blocks") {
        return makeBuilder({ maybeSingle: { data: null, error: null } });
      }
      if (table === "user_collection_cards") {
        return makeBuilder({ gt: { data: [], error: null } });
      }
      throw new Error(`unexpected table: ${table}`);
    });
    mockRpc.mockResolvedValue({ data: "req-1", error: null });

    renderSignedIn("viewer-1");

    const btn = await screen.findByRole("button", { name: /ask to join/i });
    await userEvent.click(btn);

    expect(mockRpc).toHaveBeenCalledWith("request_binder_collaboration", {
      p_collection_id: "col-1",
      p_message: null,
    });
    // Optimistic pending state after the request resolves.
    expect(
      await screen.findByText(/once they say yes/i),
    ).toBeInTheDocument();
  });

  it("shows the pending state (no request button) when one is already open", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "user_collections") {
        return makeBuilder({ maybeSingle: { data: PUBLIC_BINDER, error: null } });
      }
      if (table === "collection_members") {
        return makeBuilder({ order: { data: [], error: null } });
      }
      // An existing pending request for this viewer.
      if (table === "collection_join_requests") {
        return makeBuilder({
          maybeSingle: {
            data: { id: "req-9", status: "pending", created_at: "2026-09-17T00:00:00Z" },
            error: null,
          },
        });
      }
      // Not blocked (20261066000000).
      if (table === "collection_join_request_blocks") {
        return makeBuilder({ maybeSingle: { data: null, error: null } });
      }
      if (table === "user_collection_cards") {
        return makeBuilder({ gt: { data: [], error: null } });
      }
      throw new Error(`unexpected table: ${table}`);
    });

    renderSignedIn("viewer-1");

    expect(
      await screen.findByText(/once they say yes/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /ask to join/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /cancel request/i }),
    ).toBeInTheDocument();
  });

  it("hides the request button while the pending-request read is still in flight", async () => {
    // The read that tells us whether this viewer already has a pending request
    // resolves a beat after the binder header. Until it lands we must not offer
    // "Ask to join" — a viewer who already has one open would see a
    // button that only ever answers ZB080.
    let releasePending: (r: Result) => void = () => {};
    const pendingRead = new Promise<Result>((resolve) => {
      releasePending = resolve;
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "user_collections") {
        return makeBuilder({ maybeSingle: { data: PUBLIC_BINDER, error: null } });
      }
      if (table === "collection_members") {
        return makeBuilder({ order: { data: [], error: null } });
      }
      if (table === "collection_join_requests") {
        const builder = makeBuilder({});
        builder.maybeSingle = () => pendingRead;
        return builder;
      }
      // Not blocked (20261066000000).
      if (table === "collection_join_request_blocks") {
        return makeBuilder({ maybeSingle: { data: null, error: null } });
      }
      if (table === "user_collection_cards") {
        return makeBuilder({ gt: { data: [], error: null } });
      }
      throw new Error(`unexpected table: ${table}`);
    });

    renderSignedIn("viewer-1");

    // Binder header has rendered, so the page is past its own loading state...
    expect(await screen.findByText("Trade Binder")).toBeInTheDocument();
    // ...but no request button while the pending read is unresolved.
    expect(
      screen.queryByRole("button", { name: /ask to join/i }),
    ).not.toBeInTheDocument();

    releasePending({
      data: { id: "req-9", status: "pending", created_at: "2026-09-17T00:00:00Z" },
      error: null,
    });

    expect(
      await screen.findByText(/once they say yes/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /ask to join/i }),
    ).not.toBeInTheDocument();
  });

  it("tells a declined requester what happened instead of silently re-offering", async () => {
    // The whole point of widening useMyJoinRequest past status = 'pending':
    // a decline used to drop the page back to a bare "Ask to join"
    // with no trace, which reads as the app having lost the request.
    mockFrom.mockImplementation((table: string) => {
      if (table === "user_collections") {
        return makeBuilder({ maybeSingle: { data: PUBLIC_BINDER, error: null } });
      }
      if (table === "collection_members") {
        return makeBuilder({ order: { data: [], error: null } });
      }
      if (table === "collection_join_requests") {
        return makeBuilder({
          table,
          maybeSingle: {
            data: { id: "req-7", status: "rejected", created_at: "2026-09-17T00:00:00Z" },
            error: null,
          },
        });
      }
      // Declined once, not blocked.
      if (table === "collection_join_request_blocks") {
        return makeBuilder({
          maybeSingle: { data: { rejected_count: 1, blocked_at: null }, error: null },
        });
      }
      if (table === "user_collection_cards") {
        return makeBuilder({ gt: { data: [], error: null } });
      }
      throw new Error(`unexpected table: ${table}`);
    });

    renderSignedIn("viewer-1");

    expect(await screen.findByText(/owner declined your request/i)).toBeInTheDocument();
    // No button at all: once the decline is stated, the UI does not invite a
    // re-ask. (The server would still accept one under the strike limit.)
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    // makeBuilder ignores filters when it resolves, so the rendered output
    // alone cannot tell a widened read from the old pending-only one. Pin the
    // query itself: a status filter here is the regression.
    expect(
      eqCalls.filter(([t, col]) => t === "collection_join_requests" && col === "status"),
    ).toEqual([]);
  });

  it("shows a blocked requester the same declined state, never a ban notice", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "user_collections") {
        return makeBuilder({ maybeSingle: { data: PUBLIC_BINDER, error: null } });
      }
      if (table === "collection_members") {
        return makeBuilder({ order: { data: [], error: null } });
      }
      if (table === "collection_join_requests") {
        return makeBuilder({
          maybeSingle: {
            data: { id: "req-7", status: "rejected", created_at: "2026-09-17T00:00:00Z" },
            error: null,
          },
        });
      }
      // Three declines -> auto-blocked (20261066000000).
      if (table === "collection_join_request_blocks") {
        return makeBuilder({
          maybeSingle: {
            data: { rejected_count: 3, blocked_at: "2026-09-17T12:00:00Z" },
            error: null,
          },
        });
      }
      if (table === "user_collection_cards") {
        return makeBuilder({ gt: { data: [], error: null } });
      }
      throw new Error(`unexpected table: ${table}`);
    });

    renderSignedIn("viewer-1");

    // Identical to the plain declined state — a blocked requester is never told
    // they are blocked, so the two are indistinguishable from the outside.
    expect(await screen.findByText(/owner declined your request/i)).toBeInTheDocument();
    expect(screen.queryByText(/block/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/accepting further requests/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows a manage link (no request button) to the owner", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "user_collections") {
        return makeBuilder({ maybeSingle: { data: PUBLIC_BINDER, error: null } });
      }
      if (table === "collection_members") {
        return makeBuilder({ order: { data: [], error: null } });
      }
      // Not blocked (20261066000000).
      if (table === "collection_join_request_blocks") {
        return makeBuilder({ maybeSingle: { data: null, error: null } });
      }
      if (table === "user_collection_cards") {
        return makeBuilder({ gt: { data: [], error: null } });
      }
      throw new Error(`unexpected table: ${table}`);
    });

    // owner_user_id === session user
    renderSignedIn("owner-2");

    expect(await screen.findByRole("link", { name: "Binder settings" })).toHaveAttribute(
      "href",
      "/collection/binder",
    );
    expect(
      screen.queryByRole("button", { name: /ask to join/i }),
    ).not.toBeInTheDocument();
    // The owner path must not query collection_join_requests as the requester.
    await waitFor(() => expect(mockRpc).not.toHaveBeenCalled());
  });

  it("says so when the cards fail to load, instead of calling the binder empty", async () => {
    mockFrom.mockImplementation((table: string) =>
      table === "user_collections"
        ? makeBuilder({ maybeSingle: { data: PUBLIC_BINDER, error: null } })
        : makeBuilder({ gt: { data: null, error: { message: "boom" } } }),
    );
    renderPage();
    expect(await screen.findByText("The cards didn’t load")).toBeInTheDocument();
    expect(screen.queryByText("Nothing in it yet")).not.toBeInTheDocument();
  });
});
