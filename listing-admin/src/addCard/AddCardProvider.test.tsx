import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useNavigate } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  active: {} as Record<string, unknown>,
  caps: {} as Record<string, unknown>,
  raw: {} as Record<string, number>,
  lots: [] as unknown[],
  quick: vi.fn(async (_v: unknown) => {}),
  reduce: vi.fn(async (_v: unknown) => {}),
  count: vi.fn(async (_v: unknown) => {}),
  gradedCount: vi.fn(async (_v: unknown) => {}),
  addLot: vi.fn(async (..._a: unknown[]) => {}),
  row: null as unknown,
}));
vi.mock("../activeCollection", () => ({ useActiveCollection: () => h.active }));
vi.mock("../useCollectionCapabilities", () => ({ useCollectionCapabilities: () => h.caps }));
vi.mock("../useSubscriptionTier", () => ({ useSubscriptionTier: () => ({ tier: "free" }) }));
vi.mock("../useCollection", async (o) => ({
  ...(await o<object>()),
  useCollectionQuantities: () => ({ data: h.raw, refetch: vi.fn() }),
  useCollectionAdjust: () => ({ mutateAsync: h.count }),
}));
vi.mock("../useGradedCollection", async (o) => ({
  ...(await o<object>()),
  useGradedCollectionQuantities: () => ({ data: {}, refetch: vi.fn() }),
  useGradedCollectionAdjust: () => ({ mutateAsync: h.gradedCount }),
}));
vi.mock("../useCollectionLots", async (o) => ({
  ...(await o<object>()),
  addCollectionLot: h.addLot,
  collectionLotsQuery: (u: string, c: string) => ({ queryKey: ["lots", u, c], queryFn: async () => h.lots }),
  useQuickAdjustLot: () => ({ mutateAsync: h.quick }),
  useReduceLotQuantity: () => ({ mutateAsync: h.reduce }),
}));
vi.mock("../supabaseClient", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.row, error: null }) }) }) }),
  },
}));

import { ToastProvider } from "../toast";
import { AddCardProvider, useAddCard, type AddCardTarget } from "./AddCardProvider";

const session = { user: { id: "u1" } } as Session;
const one: AddCardTarget = { id: "c1", name: "Mewtwo", tcgplayer_prices_by_finish: { Holofoil: { market_cents: 500 } } };
const two: AddCardTarget = {
  id: "c2", name: "Pikachu",
  tcgplayer_prices_by_finish: { Normal: { market_cents: 100 }, "Reverse Holofoil": { market_cents: 200 } },
};

function Buttons({ card }: { card: AddCardTarget }) {
  const api = useAddCard();
  const go = useNavigate();
  return (
    <>
      <button onClick={() => api.openAdd(card)}>plus</button>
      <button onClick={() => api.removeOne(card)}>minus</button>
      <button onClick={() => api.openVersions(card)}>versions</button>
      <button onClick={() => api.openDetails(card)}>details</button>
      <button onClick={() => api.openGraded(card)}>graded</button>
      <button onClick={() => go("/auth")}>to auth</button>
      <button onClick={() => go("/")}>to home</button>
      <span>{api.canAdd ? "can add" : "read only"}</span>
    </>
  );
}

const tree = (s: Session | null, card: AddCardTarget, qc: QueryClient) => (
  <QueryClientProvider client={qc}>
    <ToastProvider>
      <AddCardProvider session={s}>
        <Buttons card={card} />
      </AddCardProvider>
    </ToastProvider>
  </QueryClientProvider>
);
function show(s: Session | null, card: AddCardTarget) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(tree(s, card, qc), { wrapper: ({ children }) => <MemoryRouter>{children}</MemoryRouter> });
  return { signIn: (next: Session | null) => r.rerender(tree(next, card, qc)) };
}
const tap = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  h.active = { collectionId: "p", binderId: null, isPersonal: true, isResolving: false, collection: { name: "Mine" } };
  h.caps = { isMember: true, canWriteCards: true };
  h.raw = {};
  h.lots = [];
  h.row = null;
});

describe("adding", () => {
  it("adds a one-version card straight away, as that version, and Undo takes it out", async () => {
    const { signIn } = show(session, one);
    const rerender = () => signIn({ ...session });
    await tap("plus");
    expect(h.quick).toHaveBeenLastCalledWith({ cardId: "c1", cardType: "Holo", delta: 1 });
    expect(await screen.findByText("Mewtwo added to My Collection")).toBeInTheDocument();
    // Switching binders in between must not move the Undo to the new one.
    h.active = { ...h.active, collectionId: "b", binderId: "b", isPersonal: false };
    rerender();
    await tap("Undo");
    expect(h.quick).toHaveBeenLastCalledWith({
      cardId: "c1", cardType: "Holo", delta: -1, target: { collectionId: "p", binderId: null },
    });
  });

  it("closes an open sheet when the page changes", async () => {
    show(session, two);
    await tap("plus");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await tap("to auth");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks which version to take away when several are owned", async () => {
    show(session, two);
    await tap("versions");
    expect(screen.getByRole("dialog", { name: "Which Pikachu?" })).toBeInTheDocument();
  });

  it("asks which version when there are several", async () => {
    show(session, two);
    await tap("plus");
    expect(screen.getByRole("dialog", { name: "Which Pikachu?" })).toBeInTheDocument();
    expect(h.quick).not.toHaveBeenCalled();
  });

  it("looks up the versions when the caller doesn't have them", async () => {
    h.row = { ...one };
    show(session, { id: "c1", name: "Mewtwo" });
    await tap("plus");
    await waitFor(() => expect(h.quick).toHaveBeenCalledWith(expect.objectContaining({ cardType: "Holo" })));
  });

  it("refuses an archived binder", async () => {
    h.caps = { isMember: true, canWriteCards: false, isArchived: true };
    show(session, one);
    expect(screen.getByText("read only")).toBeInTheDocument();
    await tap("plus");
    await tap("minus");
    await tap("details");
    await tap("graded");
    expect(h.quick).not.toHaveBeenCalled();
    expect(h.count).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("saves price and date in My Collection", async () => {
    show(session, one);
    await tap("details");
    fireEvent.change(await screen.findByLabelText("Price each"), { target: { value: "59.99" } });
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2025-03-03" } });
    await tap("Add to My Collection");
    expect(h.addLot).toHaveBeenCalledWith("u1", "c1",
      { card_type: "Holo", quantity: 1, price_cents: 5999, acquired_at: "2025-03-03" }, h.active);
  });

  it("hides price and date in another binder and only saves the count", async () => {
    h.active = { ...h.active, binderId: "b", isPersonal: false, collection: { name: "Trades" } };
    show(session, one);
    await tap("details");
    expect(await screen.findByRole("button", { name: "Add to Trades" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Price each")).toBeNull();
    await tap("Add to Trades");
    expect(h.count).toHaveBeenCalledWith({ cardId: "c1", cardType: "Holo", delta: 1 });
    expect(h.addLot).not.toHaveBeenCalled();
  });

  it("adds the picked grade", async () => {
    show(session, one);
    await tap("graded");
    await tap("9");
    await tap("Add PSA 9");
    expect(h.addLot).toHaveBeenCalledWith("u1", "c1",
      expect.objectContaining({ grading_company: "PSA", grade: "9", quantity: 1, price_cents: null }), h.active);
  });
});

describe("taking one away", () => {
  it("asks before losing a saved price", async () => {
    h.raw = { "c1::Holo": 1 };
    h.lots = [{ id: "l1", card_type: "Holo", quantity: 1, price_cents: 6000, acquired_at: "2025-03-03", grading_company: null, grade: null }];
    show(session, one);
    await tap("minus");
    expect(await screen.findByText(/bought Mar 3, 2025 for \$60/)).toBeInTheDocument();
    expect(h.reduce).not.toHaveBeenCalled();
    await tap("Remove it");
    expect(h.reduce).toHaveBeenCalledWith({ id: "l1", amount: 1, cardId: "c1" });
  });

  it("only changes the count in another binder", async () => {
    h.active = { ...h.active, binderId: "b", isPersonal: false };
    h.raw = { "c1::Holo": 2 };
    show(session, one);
    await tap("minus");
    await waitFor(() => expect(h.count).toHaveBeenCalledWith({ cardId: "c1", cardType: "Holo", delta: -1 }));
  });
});

describe("signed out", () => {
  const leaveForAuth = async () => {
    await tap("plus");
    fireEvent.click(screen.getByRole("link", { name: "Create a free account" }));
    await screen.findByText("can add");
  };

  it("keeps the card and adds it once after signing up", async () => {
    const { signIn } = show(null, one);
    await leaveForAuth();
    expect(h.quick).not.toHaveBeenCalled();
    signIn(session);
    expect(h.quick).not.toHaveBeenCalled(); // still on /auth
    await tap("to home");
    await waitFor(() => expect(h.quick).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "Undo" })).toBeInTheDocument();
    signIn(null);
    signIn(session);
    expect(h.quick).toHaveBeenCalledTimes(1);
  });

  it("forgets the card when they leave without an account", async () => {
    const { signIn } = show(null, one);
    await leaveForAuth();
    await tap("to home");
    signIn(session);
    await act(async () => {});
    expect(h.quick).not.toHaveBeenCalled();
  });

  it("adds nothing for someone who just signs in", async () => {
    show(session, one);
    await act(async () => {});
    expect(h.quick).not.toHaveBeenCalled();
  });
});
