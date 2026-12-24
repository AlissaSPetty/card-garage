import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SealedMsrpPanel from "./SealedMsrpPanel";
import type { SealedMsrpCount, SealedMsrpRow } from "./sealedMsrpAdmin";

/**
 * The /admin Sealed MSRPs panel: server-side filters, honest counts, the
 * preview + confirm step, hand-entered protection, per-row edits, errors shown.
 */

const state = vi.hoisted(() => ({
  rows: [] as SealedMsrpRow[],
  total: 0,
  counts: [] as SealedMsrpCount[],
  rowsError: null as { message: string } | null,
  countsError: null as { message: string } | null,
  rpcError: null as { message: string } | null,
  rpcResult: {} as Record<string, unknown>,
  calls: [] as string[],
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
}));

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      const isCounts = table === "admin_sealed_msrp_counts";
      const settled = Promise.resolve(
        isCounts
          ? { data: state.counts, error: state.countsError }
          : { data: state.rows, error: state.rowsError, count: state.total },
      );
      const proxy: unknown = new Proxy(settled, {
        get(target, prop) {
          if (prop === "then" || prop === "catch" || prop === "finally") {
            return (target as never as Record<string, () => void>)[prop as string]!.bind(target);
          }
          return (...args: unknown[]) => {
            if (!isCounts && prop !== "select") {
              state.calls.push(`${String(prop)} ${args.filter((a) => typeof a !== "object").join(" ")}`);
            }
            return proxy;
          };
        },
      });
      return proxy;
    },
    rpc: (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      return Promise.resolve({ data: state.rpcResult, error: state.rpcError });
    },
  },
}));

const row = (i: number, over: Partial<SealedMsrpRow> = {}): SealedMsrpRow => ({
  id: `id-${i}`,
  name: `Box ${i}`,
  card_set: "Fusion Strike",
  category: "elite_trainer_box",
  set_release_date: "2021-11-12",
  era: "swsh",
  tcgplayer_price_cents: 9000,
  retail_price_cents: null,
  status: "missing",
  ...over,
});

let queryClient: QueryClient;
async function renderPanel(ready: RegExp | null = /^Showing/) {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SealedMsrpPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  if (ready) await screen.findByText(ready);
}

const button = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const BULK_PRICE = "Price for the selection, in dollars";
const priceOf = (i: number) => `New MSRP for Box ${i}, in dollars`;

beforeEach(() => {
  state.rows = [row(1), row(2)];
  state.total = 2;
  state.counts = [
    { era: "swsh", category: "elite_trainer_box", status: "missing", n: 1300 },
    { era: "sv_me", category: null, status: "estimate", n: 200 },
    { era: "sv_me", category: null, status: "manual", n: 100 },
  ];
  state.rowsError = state.countsError = state.rpcError = null;
  state.rpcResult = { requested: 2, processed: 2, skipped: { hand_entered: 0, not_sealed: 0, unchanged: 0 } };
  state.calls = [];
  state.rpcCalls = [];
});
afterEach(cleanup);

describe("reading", () => {
  it("shows coverage from the server counts, not from the fetched rows", async () => {
    await renderPanel();
    expect((await screen.findByTestId("msrp-coverage")).textContent).toBe(
      "300 of 1,600 sealed products have an MSRP (18.8%).",
    );
    expect(screen.getByRole("option", { name: "Missing (1300)" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /^Feed/ })).toBeNull();
  });

  it("asks for missing products first, capped, and says when there are more", async () => {
    state.rows = Array.from({ length: 200 }, (_, i) => row(i));
    state.total = 1300;
    await renderPanel();
    expect(state.calls).toEqual(["eq status missing", "in era", "order tcgplayer_price_cents", "order id", "limit 200"]);
    expect(screen.getByTestId("msrp-showing").textContent).toBe(
      "Showing 200 of 1,300. Narrow the filters to reach the rest.",
    );
    expect(button(/^Select all shown \(200\)$/)).toBeTruthy();
  });

  it("opens on Sword & Shield onward, with a count that leaves older products out (AC-3.9)", async () => {
    state.counts.push({ era: "older", category: null, status: "missing", n: 999 });
    await renderPanel();
    expect((screen.getByLabelText("Released") as HTMLSelectElement).value).toBe("swsh_on");
    expect(await screen.findByRole("option", { name: "Sword & Shield onward (1300)" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Missing (1300)" })).toBeTruthy();
    expect(screen.getByRole("table", { name: "MSRP coverage by release era" }).querySelectorAll("tbody tr")).toHaveLength(4);
    expect(screen.queryByRole("button", { name: "Reset filters" })).toBeNull();
  });

  it("filters server-side and drops the selection", async () => {
    await renderPanel();
    fireEvent.click(button(/^Select all shown/));
    expect(screen.getByTestId("msrp-selected-count").textContent).toBe("2 selected");
    type("Released", "swsh");
    await waitFor(() => expect(state.calls).toContain("eq era swsh"));
    expect(screen.getByTestId("msrp-selected-count").textContent).toBe("0 selected");
    type("Category", "none");
    await waitFor(() => expect(state.calls).toContain("is category"));
    type("Name contains", "elite -center");
    await waitFor(() => expect(state.calls).toContain("not name ilike %center%"));
    expect(state.calls).toContain("ilike name %elite%");
    fireEvent.click(button(/^Reset filters$/));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reset filters" })).toBeNull());
    expect((screen.getByLabelText("Status") as HTMLSelectElement).value).toBe("missing");
    expect((screen.getByLabelText("Released") as HTMLSelectElement).value).toBe("swsh_on");
  });

  it("links each product and shows its price with its source", async () => {
    state.rows = [row(1, { status: "estimate", retail_price_cents: 4999 })];
    await renderPanel();
    expect(screen.getByRole("link", { name: "Box 1" }).getAttribute("href")).toBe("/card/id-1");
    const cells = screen.getByRole("link", { name: "Box 1" }).closest("tr")!.textContent!;
    expect(cells).toContain("Fusion Strike · 2021-11-12");
    expect(cells).toContain("$90.00");
    expect(cells).toContain("$49.99Estimate");
  });

  it("shows load errors", async () => {
    state.rowsError = { message: "rows broke" };
    state.countsError = { message: "counts broke" };
    await renderPanel(null);
    await screen.findByText(/rows broke/);
    await screen.findByText(/counts broke/);
  });
});

describe("bulk", () => {
  it("previews, then sends only after confirm, and reports the result", async () => {
    await renderPanel();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    expect(button(/^Preview$/).disabled).toBe(true);
    fireEvent.click(button(/^Select all shown/));
    type(BULK_PRICE, "$39.99");
    fireEvent.click(button(/^Preview$/));
    expect(screen.getByTestId("msrp-preview").textContent).toBe("Set $39.99 on 2 products.");
    expect(document.activeElement).toBe(screen.getByRole("alertdialog"));
    expect(screen.queryByLabelText(/Overwrite hand-entered/)).toBeNull();
    expect(state.rpcCalls).toEqual([]);

    fireEvent.click(button(/^Set price on 2$/));
    await screen.findByText("Set $39.99 on 2 products.", { selector: "[role=status]" });
    expect(state.rpcCalls).toEqual([
      {
        fn: "admin_sealed_msrp_bulk",
        args: { p_card_ids: ["id-1", "id-2"], p_action: "set", p_cents: 3999, p_overwrite_manual: false },
      },
    ]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByTestId("msrp-selected-count").textContent).toBe("0 selected");
    expect(invalidate.mock.calls.map(([f]) => f!.queryKey![0])).toEqual([
      "admin-sealed-msrp",
      "admin-sealed-msrp-counts",
      "pokemon-dashboard-sealed-grid",
      "search-sealed",
      "card-detail-identity",
      "collection-sealed-meta",
      "collection-sealed-ghosts",
    ]);
  });

  it("skips hand-entered prices unless overwrite is ticked", async () => {
    state.rows = [row(1), row(2, { status: "manual", retail_price_cents: 5999 })];
    await renderPanel();
    fireEvent.click(button(/^Select all shown/));
    type(BULK_PRICE, "39.99");
    fireEvent.click(button(/^Preview$/));
    expect(screen.getByTestId("msrp-preview").textContent).toContain("1 hand-entered price will be skipped.");
    expect(button(/^Set price on 1$/)).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Overwrite hand-entered/));
    expect(screen.getByTestId("msrp-preview").textContent).toContain("1 hand-entered price will be replaced.");
    fireEvent.click(button(/^Set price on 2$/));
    await waitFor(() => expect(state.rpcCalls).toHaveLength(1));
    expect(state.rpcCalls[0].args.p_overwrite_manual).toBe(true);
  });

  it("closes the preview when the price, selection or Escape changes it, and forgets overwrite", async () => {
    state.rows = [row(1), row(2, { status: "manual", retail_price_cents: 5999 })];
    await renderPanel();
    fireEvent.click(button(/^Select all shown/));
    const open = () => fireEvent.click(button(/^Preview$/));
    type(BULK_PRICE, "39.99");
    open();
    fireEvent.click(screen.getByLabelText(/Overwrite hand-entered/));
    type(BULK_PRICE, "49.99");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    open();
    expect((screen.getByLabelText(/Overwrite hand-entered/) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByLabelText("Select Box 1"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    open();
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(state.rpcCalls).toEqual([]);
  });

  it("rejects a bad price without a preview, and shows an RPC error", async () => {
    await renderPanel();
    fireEvent.click(button(/^Select all shown/));
    type(BULK_PRICE, "49.999");
    fireEvent.click(button(/^Preview$/));
    expect(screen.getByRole("alert").textContent).toMatch(/at most 2 decimal/);
    expect(screen.queryByRole("alertdialog")).toBeNull();

    state.rpcError = { message: "admin_sealed_msrp_bulk: operator only" };
    type(BULK_PRICE, "49.99");
    fireEvent.click(button(/^Preview$/));
    fireEvent.click(button(/^Set price on 2$/));
    expect((await screen.findByRole("alert")).textContent).toBe("Failed: admin_sealed_msrp_bulk: operator only");
    // The selection is kept so it can be retried.
    expect(screen.getByTestId("msrp-selected-count").textContent).toBe("2 selected");
  });
});

describe("one row", () => {
  it("saves with Enter and moves on to the next product", async () => {
    await renderPanel();
    type(priceOf(1), "49.99");
    const input = screen.getByLabelText(priceOf(1));
    input.focus();
    fireEvent.submit(input);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(priceOf(2))));
    expect(state.rpcCalls[0].args).toEqual({
      p_card_ids: ["id-1"], p_action: "set", p_cents: 4999, p_overwrite_manual: false,
    });
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("replaces a hand-entered price and reports the old one", async () => {
    state.rows = [row(1, { status: "manual", retail_price_cents: 5999 })];
    state.rpcResult = { processed: 1 };
    await renderPanel();
    type(priceOf(1), "49.99");
    fireEvent.click(button(/^Save the MSRP for Box 1$/));
    await screen.findByText("Box 1 (was $59.99): Set $49.99 on 1 product.");
    expect(state.rpcCalls[0].args.p_overwrite_manual).toBe(true);
  });

  it("warns about a price far from TCGplayer without blocking it", async () => {
    await renderPanel();
    type(priceOf(1), "900.01");
    expect(screen.getByText(/Far from the \$90.00 TCGplayer price/)).toBeTruthy();
    fireEvent.click(button(/^Save the MSRP for Box 1$/));
    await waitFor(() => expect(state.rpcCalls).toHaveLength(1));
  });

  it("shows a bad price and an RPC error in the row", async () => {
    await renderPanel();
    type(priceOf(1), "abc");
    fireEvent.click(button(/^Save the MSRP for Box 1$/));
    expect(screen.getByRole("alert").closest("tr")!.textContent).toContain("Enter a dollar amount like 49.99.");
    expect(state.rpcCalls).toEqual([]);

    state.rpcError = { message: "boom" };
    type(priceOf(1), "49.99");
    fireEvent.click(button(/^Save the MSRP for Box 1$/));
    await waitFor(() =>
      expect(screen.getAllByRole("alert").some((a) => a.closest("tr")?.textContent?.includes("boom"))).toBe(true),
    );
    expect((screen.getByLabelText(priceOf(1)) as HTMLInputElement).value).toBe("49.99");
  });

  it("offers Clear and No MSRP only where they apply", async () => {
    state.rows = [
      row(1),
      row(2, { status: "estimate", retail_price_cents: 4999 }),
      row(3, { status: "manual", retail_price_cents: 5999 }),
      row(4, { status: "blanked" }),
    ];
    await renderPanel();
    const has = (name: string) => screen.queryByRole("button", { name }) != null;
    const clear = (i: number) => `Clear the MSRP setting for Box ${i}`;
    const blank = (i: number) => `Mark Box ${i} as having no MSRP`;
    expect([1, 2, 3, 4].map((i) => has(clear(i)))).toEqual([false, false, true, true]);
    expect([1, 2, 3, 4].map((i) => has(blank(i)))).toEqual([true, true, true, false]);

    fireEvent.click(screen.getByRole("button", { name: clear(3) }));
    await waitFor(() => expect(state.rpcCalls).toHaveLength(1));
    await waitFor(() => expect(button(/Mark Box 1 as/).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: blank(1) }));
    await waitFor(() => expect(state.rpcCalls).toHaveLength(2));
    expect(state.rpcCalls.map((c) => [c.args.p_action, c.args.p_cents, c.args.p_card_ids])).toEqual([
      ["clear", null, ["id-3"]],
      ["blank", null, ["id-1"]],
    ]);
  });
});
