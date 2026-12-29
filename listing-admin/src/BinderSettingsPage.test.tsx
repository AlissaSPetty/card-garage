/** Binder settings: who is offered what, and that nothing final happens on one tap. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import BinderSettingsPage from "./BinderSettingsPage";
import type { MyCollection } from "./useMyCollections";
import { ToastProvider } from "./toast";

const s = vi.hoisted(() => ({
  binder: null as unknown,
  tier: "seller_pro",
  rpc: vi.fn(),
  invoke: vi.fn(),
  tables: {} as Record<string, unknown>,
  read: [] as string[],
}));

vi.mock("./supabaseClient", () => {
  const from = (table: string) => {
    s.read.push(table);
    const result = Promise.resolve({ data: s.tables[table] ?? [], error: null });
    const b: Record<string, unknown> = {
      then: result.then.bind(result),
      maybeSingle: () => Promise.resolve({ data: s.tables[table] ?? null, error: null }),
    };
    for (const k of ["select", "eq", "order"]) b[k] = () => b;
    return b;
  };
  return {
    supabase: { from, rpc: (...a: unknown[]) => s.rpc(...a), functions: { invoke: s.invoke } },
  };
});
vi.mock("./activeCollection", () => ({
  useActiveCollection: () => ({ collection: s.binder }),
  writeActiveCollectionId: vi.fn(),
}));
vi.mock("./useMyCollections", () => ({
  myCollectionsKey: (id: string) => ["my-collections", id],
  useMyCollections: () => ({ data: [s.binder], isError: false }),
}));
vi.mock("./binders/useBinderSummaries", () => ({
  useBinderSummaries: () => ({ counts: { b1: { cards: 4, boxes: 0 } }, covers: {}, members: {} }),
}));
vi.mock("./useSubscriptionTier", () => ({
  useSubscriptionTier: () => ({ tier: s.tier, tierReady: true }),
}));
vi.mock("./useIsOperator", () => ({ useIsOperator: () => ({ isOperator: false }) }));
vi.mock("./alerts/useTrialAvailable", () => ({ useTrialAvailable: () => true }));

const binder = (over: Partial<MyCollection> = {}) =>
  ({
    id: "b1",
    name: "Eevee & friends",
    is_default: false,
    role: "owner",
    archived_at: null,
    visibility: "public",
    share_token: "tok",
    ...over,
  }) as MyCollection;

const MEMBERS = [
  { user_id: "me", role: "owner", display_name: "Alex", email: "alex@x.test" },
  { user_id: "sam", role: "collaborator", display_name: "Sam", email: null },
];
const REQUEST = {
  request_id: "r1",
  requester_user_id: "mia",
  display_name: "Mia",
  created_at: new Date().toISOString(),
};

function show(path = "/collection/binder", userId = "me") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <BinderSettingsPage session={{ user: { id: userId } } as unknown as Session} />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.queryByRole("button", { name });
const called = () => s.rpc.mock.calls.map(([fn]) => fn);

beforeEach(() => {
  s.binder = binder();
  s.tier = "seller_pro";
  s.tables = {};
  s.read.length = 0;
  s.invoke.mockReset().mockResolvedValue({ data: { mode: "sent" }, error: null });
  s.rpc.mockReset().mockImplementation((fn: string) =>
    Promise.resolve({
      data:
        fn === "binder_members"
          ? MEMBERS
          : fn === "binder_join_requests"
            ? [REQUEST]
            : fn === "binder_blocked_requesters"
              ? [{ requester_user_id: "ri", username: "Riley", block_reason: "manual", rejected_count: 1 }]
              : null,
      error: null,
    }),
  );
});

describe("the owner", () => {
  it("gets every control", async () => {
    show();
    await screen.findByText("Mia");
    for (const name of ["Rename", "Hand it over to someone else", /^Archive/, "Delete binder", "Manage Sam"]) {
      await waitFor(() => expect(button(name)).toBeInTheDocument());
    }
    expect(button("Leave this binder")).not.toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /Blocked people/ })).toBeInTheDocument();
  });

  it("answers a request to join", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Accept Mia" }));
    await waitFor(() =>
      expect(s.rpc).toHaveBeenCalledWith("approve_join_request", { p_request_id: "r1" }),
    );
  });

  it("deletes only after typing DELETE", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete binder" }));
    const go = screen.getByRole("button", { name: "Delete forever" });
    expect(go).toBeDisabled();
    fireEvent.submit(go.closest("form")!);
    expect(called()).not.toContain("delete_binder");
    fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), { target: { value: "DELETE" } });
    fireEvent.click(go);
    await waitFor(() => expect(called()).toContain("delete_binder"));
  });

  it("asks before removing someone", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Manage Sam" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove from this binder" }));
    expect(called()).not.toContain("revoke_collaborator");
    fireEvent.click(screen.getByRole("button", { name: "Remove them" }));
    await waitFor(() =>
      expect(s.rpc).toHaveBeenCalledWith("revoke_collaborator", { p_collection_id: "b1", p_user_id: "sam" }),
    );
  });

  it("offers no second handover, and no cancel, while one is waiting", async () => {
    s.tables.collection_ownership_transfers = {
      id: "t",
      to_user: "sam",
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 1e8).toISOString(),
    };
    show();
    expect(await screen.findByRole("heading", { name: "Waiting for Sam" })).toBeInTheDocument();
    expect(button("Hand it over to someone else")).not.toBeInTheDocument();
    expect(button(/cancel|take it back/i)).not.toBeInTheDocument();
  });

  it("says so when the invitation email was not sent", async () => {
    s.invoke.mockResolvedValue({ data: { mode: "stub" }, error: null });
    show();
    await waitFor(() => expect(button("Invite someone")).toBeEnabled());
    fireEvent.click(button("Invite someone")!);
    fireEvent.change(screen.getByLabelText("Their email address"), { target: { value: "jo@x.test" } });
    fireEvent.click(button("Send invitation")!);
    expect(await screen.findByText(/the email didn’t go out/)).toBeInTheDocument();
    expect(s.invoke).toHaveBeenCalledWith("collection-invite", {
      body: { collection_id: "b1", invited_email: "jo@x.test" },
    });
  });

  it("shows a full free binder the upgrade without shutting out one a member's plan makes bigger", async () => {
    s.tier = "free";
    show();
    await waitFor(() => expect(button("Invite someone")).toBeEnabled());
    fireEvent.click(button("Invite someone")!);
    expect(screen.getByText("1 of 1 used")).toBeInTheDocument();
    expect(screen.getByText("Collect with more friends")).toBeInTheDocument();
    fireEvent.click(button("Invite them")!);
    expect(screen.getByLabelText("Their email address")).toBeInTheDocument();
  });
});

describe("everyone else", () => {
  it("someone in it can leave, and is offered and asks for nothing the owner has", async () => {
    s.binder = binder({ role: "collaborator" });
    s.rpc.mockResolvedValue({
      data: [
        { user_id: "jo", role: "owner", display_name: "Jo" },
        { user_id: "me", role: "collaborator", display_name: "Alex" },
      ],
      error: null,
    });
    show();
    expect(await screen.findByText("Jo’s binder. You can add and remove cards")).toBeInTheDocument();
    for (const name of ["Rename", /^Archive/, "Delete binder", "Invite someone", /Hand it/, "Private", /Manage/]) {
      expect(button(name)).not.toBeInTheDocument();
    }
    expect(new Set(called())).toEqual(new Set(["binder_members"]));
    expect(s.read).not.toContain("collection_invites");
    expect(s.read).not.toContain("collection_ownership_transfers");
    fireEvent.click(button("Leave this binder")!);
    expect(called()).not.toContain("leave_binder");
    fireEvent.click(button("Leave it")!);
    await waitFor(() => expect(called()).toContain("leave_binder"));
  });

  it("can't reach the blocked list by its address", async () => {
    s.binder = binder({ role: "collaborator" });
    show("/collection/binder?view=blocked");
    expect(await screen.findByRole("heading", { level: 1, name: "Eevee & friends" })).toBeInTheDocument();
    expect(called()).not.toContain("binder_blocked_requesters");
  });

  it("an archived binder can be restored or deleted, not changed or shared", async () => {
    s.binder = binder({ archived_at: "2026-01-01" });
    show();
    expect(await screen.findByRole("button", { name: "Restore it" })).toBeInTheDocument();
    expect(button("Delete binder")).toBeInTheDocument();
    for (const name of ["Rename", "Invite someone", "Copy link", /Hand it/, /Copy cards/, "Private"]) {
      expect(button(name)).not.toBeInTheDocument();
    }
  });

  it("your own collection has nothing to share, hand over or delete", () => {
    s.binder = binder({ is_default: true, visibility: "private", share_token: null });
    show();
    expect(screen.getByText("Only you can see your collection.")).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1); // Back
  });
});

it("a private binder shows no link", async () => {
  s.binder = binder({ visibility: "private" });
  show();
  expect(await screen.findByText("Only people in this binder can see it.")).toBeInTheDocument();
  expect(button("Copy link")).not.toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain("/b/tok");
});
