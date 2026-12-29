/**
 * The binder list in the header's sheet.
 *
 * Load-bearing: clicking a name goes to /collection even when that binder is
 * ALREADY active (issue #56), and the free limits never show up for a paid
 * account or sell anything inside the iPhone app.
 */
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import BinderSwitcher from "./BinderSwitcher";
import type { MyCollection } from "./useMyCollections";
import type { SubscriptionTier } from "./tierConfig";

const ACTIVE_ID = "binder-active";

const row = (id: string, name: string, over: Partial<MyCollection> = {}) =>
  ({
    id,
    name,
    is_default: false,
    archived_at: null,
    role: "owner",
    visibility: "public",
    ...over,
  }) as MyCollection;

const BASE = [
  row("personal-1", "My Collection", { is_default: true, visibility: "private" }),
  row(ACTIVE_ID, "Active Binder", { visibility: "private" }),
  row("binder-other", "Other Binder"),
];
const FULL = [...BASE, row("b3", "Three"), row("b4", "Four"), row("b5", "Five")];

const state = vi.hoisted(() => ({
  collections: [] as unknown[],
  tier: "free" as string,
  tierReady: true,
  purchases: true,
  transfers: [] as unknown[],
  create: vi.fn(),
  accept: vi.fn(),
  reject: vi.fn(),
  archive: vi.fn(),
  restore: vi.fn(),
}));

vi.mock("./useMyCollections", () => ({
  useMyCollections: () => ({ data: state.collections, isLoading: false, error: null }),
}));
vi.mock("./activeCollection", () => ({
  useActiveCollectionId: () => [ACTIVE_ID, vi.fn()] as const,
  writeActiveCollectionId: vi.fn(),
}));
vi.mock("./useSubscriptionTier", () => ({
  useSubscriptionTier: () => ({ tier: state.tier as SubscriptionTier, tierReady: state.tierReady }),
}));
vi.mock("./alerts/useTrialAvailable", () => ({ useTrialAvailable: () => true }));
vi.mock("./nativePlatform", () => ({ purchasesAllowed: () => state.purchases }));
vi.mock("./binders/useBinderSummaries", () => ({
  useBinderSummaries: () => ({
    counts: { "binder-other": { cards: 4, boxes: 0 } },
    covers: {},
    members: {
      "binder-other": [
        { user_id: "user-1", role: "owner", display_name: "Alex" },
        { user_id: "sam", role: "collaborator", display_name: "Sam" },
      ],
    },
  }),
}));
vi.mock("./useBinder", () => {
  const m = (mutate: unknown) => () => ({ mutate, reset: vi.fn(), isPending: false, error: null });
  return {
    binderErrorMessage: (e: unknown) => String(e),
    usePendingTransfers: () => ({ data: state.transfers }),
    useCreateBinder: m(state.create),
    useAcceptTransfer: m(state.accept),
    useRejectTransfer: m(state.reject),
    useArchiveBinder: m(state.archive),
    useUnarchiveBinder: m(state.restore),
  };
});

const session = { user: { id: "user-1" } } as unknown as Session;

function PathReadout() {
  return <div data-testid="path">{useLocation().pathname}</div>;
}
function show() {
  render(
    <MemoryRouter initialEntries={["/deals"]}>
      <BinderSwitcher session={session} />
      <Routes>
        <Route path="*" element={<PathReadout />} />
      </Routes>
    </MemoryRouter>,
  );
}
const path = () => screen.getByTestId("path").textContent;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, {
    collections: BASE,
    tier: "free",
    tierReady: true,
    purchases: true,
    transfers: [],
  });
});

describe("picking a binder", () => {
  it.each(["Other Binder", "Active Binder", "My Collection"])("%s goes to /collection", (name) => {
    show();
    expect(path()).toBe("/deals");
    fireEvent.click(screen.getByText(name));
    expect(path()).toBe("/collection");
  });

  it("says what is in it and who with", () => {
    show();
    expect(screen.getByText("4 cards. You and Sam")).toBeInTheDocument();
  });
});

describe("limits", () => {
  it("offers the paid plan to a free account that is out of binders", () => {
    state.collections = FULL;
    show();
    expect(screen.getByText("5 of 5 used")).toBeInTheDocument();
    expect(screen.getByText("Room for 5 more binders")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New binder" })).not.toBeInTheDocument();
  });

  it("sells nothing in the iPhone app and still lets them archive one", () => {
    state.collections = FULL;
    state.purchases = false;
    show();
    expect(screen.getByText("You’ve used all 5 binders.")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$|upgrade|unlock|free for|paid/i);
    fireEvent.click(screen.getByRole("button", { name: "Choose one to archive" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByText("Three"));
    fireEvent.click(screen.getByRole("button", { name: "Archive it" }));
    expect(state.archive).toHaveBeenCalledWith("b3", expect.anything());
  });

  it("never shows the free limit to a paid account, or before the plan is known", () => {
    state.collections = FULL;
    state.tierReady = false;
    show();
    expect(screen.queryByText(/used/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New binder" })).toBeInTheDocument();
  });

  it("keeps a private binder private when Enter is pressed at the free limit", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "New binder" }));
    expect(screen.getByText("2 of 5 used")).toBeInTheDocument();
    const name = screen.getByLabelText("Binder name");
    fireEvent.change(name, { target: { value: " Surprise " } });
    expect(screen.getByText(/You’re using it for Active Binder/)).toBeInTheDocument();
    fireEvent.submit(name.closest("form")!);
    expect(state.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Make it public instead" }));
    expect(state.create).toHaveBeenCalledWith(
      { name: "Surprise", visibility: "public" },
      expect.anything(),
    );
  });

  it("makes a private binder by default on a paid plan", () => {
    state.tier = "seller_pro";
    show();
    fireEvent.click(screen.getByRole("button", { name: "New binder" }));
    fireEvent.change(screen.getByLabelText("Binder name"), { target: { value: "Mine" } });
    fireEvent.click(screen.getByRole("button", { name: "Make binder" }));
    expect(state.create).toHaveBeenCalledWith({ name: "Mine", visibility: "private" }, expect.anything());
  });
});

describe("handovers and archived binders", () => {
  it("answers an offer, and leaves out one that ran out", () => {
    const offer = (id: string, name: string, days: number) => ({
      id,
      collection_id: id,
      collection_name: name,
      from_user: "jo",
      expires_at: new Date(Date.now() + days * 86_400_000).toISOString(),
    });
    state.transfers = [offer("t1", "Base Set hunt", 3), offer("t2", "Too late", -1)];
    show();
    expect(screen.queryByText(/Too late/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(state.reject).toHaveBeenCalledWith("t1");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(state.accept).toHaveBeenCalledWith("t1", expect.anything());
  });

  it("lets only the owner restore an archived binder", () => {
    state.collections = [
      ...BASE,
      row("old", "Old one", { archived_at: "2026-01-01" }),
      row("theirs", "Their old one", { archived_at: "2026-01-01", role: "collaborator" }),
    ];
    show();
    expect(screen.queryByRole("button", { name: "Restore Their old one" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore Old one" }));
    expect(state.restore).toHaveBeenCalledWith("old", expect.anything());
  });
});
