import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SoldCompOutlierPanel from "./SoldCompOutlierPanel";
import type { OutlierRow } from "./outlierReview";
import { outlierRow } from "./outlierReview.testFixtures";

/**
 * The bulk outlier-review panel (data-audit PR 9). Pins the four operator
 * decisions the UI enforces: select-all is capped at the RPC cap and says so,
 * the preview states counts by source before anything is sent, "Wrong match"
 * is disabled for a mixed-source selection, and bulk "Looks right" is never
 * offered without a narrowing filter. Price-discovery PR 6 adds: launch-week
 * rows hidden by default, the toggle showing them, the phase chip, and
 * "Wrong match" disabled on a launch-week selection.
 */

const state = vi.hoisted(() => ({
  rows: [] as OutlierRow[],
  count: 0,
  facets: [] as Array<{ dimension: string; label: string; n: number }>,
  calls: [] as string[],
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  rpcReply: {} as { data?: unknown; error?: unknown },
  /** Rows of pokemon_card_pricecharting_id, or an error, or never answers. */
  matches: [] as Array<{ pokemon_card_image_id: string; matched_name: string | null; console_name: string | null }>,
  matchesError: null as { message: string } | null,
  matchesHang: false,
}));

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      const result =
        table === "admin_sold_comp_outlier_facets"
          ? { data: state.facets, error: null, count: null }
          : { data: state.rows, error: null, count: state.count };
      const settled =
        table !== "pokemon_card_pricecharting_id"
          ? Promise.resolve(result)
          : state.matchesHang
            ? new Promise(() => {})
            : Promise.resolve({ data: state.matches, error: state.matchesError });
      const proxy: unknown = new Proxy(settled, {
        get(target, prop) {
          if (prop === "then" || prop === "catch" || prop === "finally") {
            return (target as never as Record<string, () => void>)[prop as string]!.bind(target);
          }
          return (...args: unknown[]) => {
            if (table === "admin_sold_comp_outliers" && ["eq", "is", "not", "or", "limit"].includes(String(prop))) {
              state.calls.push(`${String(prop)} ${args.map(String).join(" ")}`);
            }
            return proxy;
          };
        },
      });
      return proxy;
    },
    rpc: (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      return Promise.resolve({ data: { requested: 1, processed: 1, skipped: {} }, error: null, ...state.rpcReply });
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

const BULK_REASON = "Use Wrong match for PriceCharting rows. Bad data lets the same price come back.";
const button = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;

beforeEach(() => {
  state.rows = [];
  state.count = 0;
  state.calls = [];
  state.rpcCalls = [];
  state.rpcReply = {};
  state.matches = [];
  state.matchesError = null;
  state.matchesHang = false;
  state.facets = [
    { dimension: "total", label: "all", n: 3 },
    { dimension: "source", label: "pricecharting", n: 2 },
    { dimension: "source", label: "pokemonpricetracker", n: 1 },
    { dimension: "source_side", label: "pricecharting:low", n: 2 },
    { dimension: "source_side", label: "pokemonpricetracker:high", n: 1 },
    { dimension: "pc_flag", label: "card_number_mismatch", n: 1 },
    { dimension: "card_set", label: "Base Set", n: 3 },
    { dimension: "review", label: "unreviewed", n: 3 },
  ];
});
afterEach(cleanup);

describe("SoldCompOutlierPanel", () => {
  it("select-all is capped at 200 and says so when the filter matches more", async () => {
    state.rows = Array.from({ length: 200 }, (_, i) => outlierRow(i, "pricecharting"));
    state.count = 350;
    render(<SoldCompOutlierPanel />, { wrapper });

    await screen.findByText(/350 match the filter — showing the first 200/);
    expect(state.calls).toContain("limit 200");
    fireEvent.click(button(/Select first 200 of 350 matching/));
    expect(screen.getByTestId("outlier-selected-count").textContent).toBe("200 selected");
    expect(screen.getByRole("note").textContent).toMatch(/350 rows match, but one action takes at most 200/);
  });

  it("applies a filter server-side and clears the selection", async () => {
    state.rows = [outlierRow(1, "pricecharting"), outlierRow(2, "pricecharting")];
    state.count = 2;
    render(<SoldCompOutlierPanel />, { wrapper });
    await screen.findByText("2 match the filter.");
    fireEvent.click(button(/Select all matching \(2\)/));
    expect(screen.getByTestId("outlier-selected-count").textContent).toBe("2 selected");

    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "pricecharting" } });
    await waitFor(() => expect(state.calls).toContain("eq source pricecharting"));
    expect(screen.getByTestId("outlier-selected-count").textContent).toBe("0 selected");
    fireEvent.click(screen.getByLabelText(/Card # mismatch/));
    await waitFor(() => expect(state.calls).toContain("is pc_card_number_mismatch true"));
  });

  it("previews wrong-match counts and sends the selection only after confirm", async () => {
    state.rows = [outlierRow(1, "pricecharting"), outlierRow(2, "pricecharting")];
    state.count = 2;
    render(<SoldCompOutlierPanel />, { wrapper });
    await screen.findByText("2 match the filter.");
    fireEvent.click(button(/Select all matching/));
    fireEvent.click(button(/^Wrong match…$/));

    expect(screen.getByTestId("outlier-preview").textContent).toBe(
      "Mark 2 as wrong match (PriceCharting): negative-cache 2 mappings, delete 2 comps and their PriceCharting snapshots.",
    );
    expect(state.rpcCalls).toHaveLength(0);
    fireEvent.click(button(/Confirm wrong match \(2\)/));
    await waitFor(() => expect(state.rpcCalls).toHaveLength(1));
    expect(state.rpcCalls[0]).toEqual({
      fn: "mark_pricecharting_wrong_match_bulk",
      args: {
        p_items: [
          { card_id: "card-pricecharting-1", card_type: "Holo" },
          { card_id: "card-pricecharting-2", card_type: "Holo" },
        ],
      },
    });
  });

  it("turns an open Bad data confirm off when a refetch makes a selected row PriceCharting", async () => {
    const [first, second] = [outlierRow(1, "browse_estimate"), outlierRow(2, "observed")];
    state.rows = [first, second];
    state.count = 2;
    render(<SoldCompOutlierPanel />, { wrapper });
    await screen.findByText("2 match the filter.");
    fireEvent.click(screen.getAllByRole("checkbox", { name: /^Select / })[0]);
    fireEvent.click(button(/^Bad data…$/));
    expect(button(/Confirm bad data/).disabled).toBe(false);

    state.rows = [{ ...first, source: "pricecharting" }, second];
    fireEvent.click(screen.getAllByRole("button", { name: "Looks right" })[1]);
    await waitFor(() => expect(button(/Confirm bad data/).disabled).toBe(true));
  });

  it("disables wrong match for a mixed-source selection", async () => {
    state.rows = [outlierRow(1, "pricecharting"), outlierRow(2, "pokemonpricetracker", { side: "high" })];
    state.count = 2;
    render(<SoldCompOutlierPanel />, { wrapper });
    await screen.findByText("2 match the filter.");
    fireEvent.click(screen.getByLabelText("Select Card 1 Holo"));
    expect(button(/^Wrong match…$/).disabled).toBe(false);
    fireEvent.click(screen.getByLabelText("Select Card 2 Holo"));
    expect(button(/^Wrong match…$/).disabled).toBe(true);
    expect(button(/^Wrong match…$/).title).toMatch(/every selected row is PriceCharting/);
    // The PriceCharting row is what refuses it, and the reason is readable without a hover.
    expect(button(/^Bad data…$/).disabled).toBe(true);
    expect(screen.getByText(BULK_REASON)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Select Card 1 Holo"));
    expect(button(/^Bad data…$/).disabled).toBe(false);
    expect(screen.queryByText(BULK_REASON)).toBeNull();
  });

  it("keeps bulk looks-right disabled until a narrowing filter is set", async () => {
    state.rows = [outlierRow(1, "pokemonpricetracker", { side: "high" })];
    state.count = 1;
    render(<SoldCompOutlierPanel />, { wrapper });
    await screen.findByText("1 match the filter.");
    fireEvent.click(button(/Select all matching/));
    expect(button(/^Looks right…$/).disabled).toBe(true);

    // A review-state toggle alone is not a narrowing filter.
    fireEvent.change(screen.getByLabelText("Review state"), { target: { value: "unreviewed" } });
    await screen.findByText("1 match the filter.");
    fireEvent.click(button(/Select all matching/));
    expect(button(/^Looks right…$/).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "pokemonpricetracker" } });
    await waitFor(() => expect(state.calls).toContain("eq source pokemonpricetracker"));
    expect(button(/^Looks right…$/).disabled).toBe(true); // selection was cleared
    fireEvent.click(button(/Select all matching/));
    expect(button(/^Looks right…$/).disabled).toBe(false);

    fireEvent.click(button(/^Looks right…$/));
    expect(screen.getByTestId("outlier-preview").textContent).toBe("Mark 1 as looks right (PPT 1).");
    fireEvent.click(button(/Confirm looks right \(1\)/));
    await waitFor(() => expect(state.rpcCalls).toHaveLength(1));
    expect(state.rpcCalls[0]).toMatchObject({
      fn: "review_sold_comps_bulk",
      args: { p_verdict: "confirmed_correct", p_items: [{ card_id: "card-pokemonpricetracker-1", card_type: "Holo" }] },
    });
  });

  describe("one row", () => {
    const rowButton = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
    const cell = () => screen.getByLabelText("Select Card 1 Holo").closest("tr")!.lastElementChild!;
    async function openRow(source = "pricecharting") {
      state.rows = [outlierRow(1, source)];
      state.count = 1;
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("1 match the filter.");
    }

    it("offers Wrong match for PriceCharting, and sends that one row only after the confirm (AC-3.5)", async () => {
      await openRow();
      expect(screen.queryByRole("button", { name: "Bad data" })).toBeNull();
      fireEvent.click(rowButton("Wrong match"));
      const confirm = screen.getByRole("alertdialog", { name: "Confirm wrong match for Card 1" });
      expect(confirm).toHaveTextContent("Stop using this PriceCharting match? The card won't get a PriceCharting price again.");
      expect(document.activeElement).toBe(confirm);
      expect(state.rpcCalls).toHaveLength(0);
      fireEvent.click(rowButton("Wrong match"));
      await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Wrong match saved for Card 1."));
      expect(state.rpcCalls).toEqual([
        { fn: "mark_pricecharting_wrong_match_bulk", args: { p_items: [{ card_id: "card-pricecharting-1", card_type: "Holo" }] } },
      ]);
    });

    it.each(["Cancel", "Escape"])("%s closes the confirm, sends nothing and returns focus", async (how) => {
      await openRow();
      fireEvent.click(rowButton("Wrong match"));
      if (how === "Cancel") fireEvent.click(rowButton("Cancel"));
      else fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(document.activeElement).toBe(rowButton("Wrong match"));
      expect(state.rpcCalls).toHaveLength(0);
    });

    it("keeps one row's confirm open while another row is reviewed", async () => {
      state.rows = [outlierRow(1, "pricecharting"), outlierRow(2, "observed")];
      state.count = 2;
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("2 match the filter.");
      fireEvent.click(button(/^Wrong match$/));
      state.rpcReply = { error: { message: "boom" } };
      fireEvent.click(button(/^Looks right$/));
      expect((await screen.findAllByText("Failed: boom")).length).toBeGreaterThan(0);
      expect(screen.getByRole("alertdialog")).toBeTruthy();
    });

    it("closes the confirm when a filter changes", async () => {
      await openRow();
      fireEvent.click(rowButton("Wrong match"));
      fireEvent.change(screen.getByLabelText("Side"), { target: { value: "low" } });
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("moves focus to the next card after a save, since the row is about to go", async () => {
      state.rows = [outlierRow(1, "pricecharting"), outlierRow(2, "observed")];
      state.count = 2;
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("2 match the filter.");
      fireEvent.click(rowButton("Wrong match"));
      fireEvent.click(rowButton("Wrong match"));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("link", { name: "Card 2" })));
    });

    it("shows a skip and its reason in the status line and in the row (AC-3.8)", async () => {
      state.rpcReply = { data: { requested: 1, processed: 0, skipped: { no_comp: 1, not_pricecharting: 0, launch_week: 0 } } };
      await openRow();
      fireEvent.click(rowButton("Wrong match"));
      fireEvent.click(rowButton("Wrong match"));
      await waitFor(() => expect(cell()).toHaveTextContent("Not changed: this price is already gone."));
      expect(screen.getAllByRole("status").map((el) => el.textContent)).toEqual(["Not changed: this price is already gone."]);
    });

    it("keeps Bad data for a browse estimate, sent straight away (AC-3.6)", async () => {
      await openRow("browse_estimate");
      fireEvent.click(rowButton("Bad data"));
      await waitFor(() => expect(state.rpcCalls).toHaveLength(1));
      expect(state.rpcCalls[0]).toEqual({
        fn: "review_sold_comp",
        args: { p_card_id: "card-browse_estimate-1", p_card_type: "Holo", p_verdict: "bad_data" },
      });
      expect(screen.queryByText(/^Matched/)).toBeNull();
    });

    it("says when Looks right fails", async () => {
      state.rpcReply = { data: null, error: { message: "boom" } };
      await openRow();
      fireEvent.click(rowButton("Looks right"));
      await waitFor(() => expect(cell()).toHaveTextContent("Failed: boom"));
      expect(screen.getByRole("status").textContent).toBe("Failed: boom");
    });
  });

  describe("matched PriceCharting product (BR-3.6a)", () => {
    const match = (i: number, matched_name: string | null, console_name: string | null) => ({
      pokemon_card_image_id: `card-pricecharting-${i}`, matched_name, console_name,
    });
    const rowOf = (i: number) => screen.getByLabelText(`Select Card ${i} Holo`).closest("tr")!;

    it("shows the product and set beside our own, and says when it is unknown", async () => {
      state.rows = [1, 2, 3, 4].map((i) => outlierRow(i, "pricecharting"));
      state.count = 4;
      state.matches = [match(1, "Pikachu #4", "Pokemon McDonalds 2018"), match(2, "Slurpuff", null), match(3, null, "Pokemon X")];
      render(<SoldCompOutlierPanel />, { wrapper });
      expect(await screen.findByText("Matched to: Pikachu #4 (Pokemon McDonalds 2018)")).toBeTruthy();
      expect(rowOf(1)).toHaveTextContent("Base Set");
      expect(screen.getByText("Matched to: Slurpuff")).toBeTruthy();
      expect(rowOf(3)).toHaveTextContent("Matched product unknown");
      expect(rowOf(4)).toHaveTextContent("Matched product unknown");
    });

    it("never says unknown for a new row while its read is pending", async () => {
      state.rows = [outlierRow(1, "pricecharting"), outlierRow(2, "pricecharting", { likely_cause: "condition_gap" })];
      state.count = 1;
      state.matches = [match(1, "Pikachu #4", null)];
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("Matched to: Pikachu #4");
      state.matchesHang = true;
      fireEvent.click(screen.getByLabelText(/Hide condition gaps/));
      await screen.findByLabelText("Select Card 2 Holo");
      expect(rowOf(1)).toHaveTextContent("Matched to: Pikachu #4");
      expect(screen.queryByText("Matched product unknown")).toBeNull();
    });

    it("shows one error and no match lines when the read fails; the buttons still work", async () => {
      state.rows = [outlierRow(1, "pricecharting")];
      state.count = 1;
      state.matchesError = { message: "boom" };
      render(<SoldCompOutlierPanel />, { wrapper });
      expect((await screen.findByRole("alert")).textContent).toBe("Couldn't load this: boom");
      expect(screen.queryByText(/^Matched/)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Wrong match" }));
      expect(screen.getByRole("alertdialog")).toBeTruthy();
    });
  });

  describe("launch week (price-discovery PR 6)", () => {
    const lwRow = () =>
      outlierRow(1, "pricecharting", { price_discovery_phase: "launch_week", price_discovery_day: 3 });
    const settledRow = () =>
      outlierRow(2, "pricecharting", { price_discovery_phase: "settled", price_discovery_day: 400 });
    const OR = "or price_discovery_phase.is.null,price_discovery_phase.not.in.(presale,launch_week)";

    it("hides launch-week rows by default (server filter + client guard), and select-all skips them", async () => {
      state.rows = [lwRow(), settledRow()];
      state.count = 1;
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("1 match the filter.");
      expect(state.calls).toContain(OR);
      expect((screen.getByLabelText("Hide launch week") as HTMLInputElement).checked).toBe(true);
      expect(screen.queryByLabelText("Select Card 1 Holo")).toBeNull();
      expect(screen.getByLabelText("Select Card 2 Holo")).toBeTruthy();
      expect(screen.queryByText("Launch week · day 3")).toBeNull();
      fireEvent.click(button(/Select all matching \(1\)/));
      expect(screen.getByTestId("outlier-selected-count").textContent).toBe("1 selected");
      expect(button(/^Wrong match…$/).disabled).toBe(false);
    });

    it("the toggle shows them, with a phase chip, and drops the server filter", async () => {
      state.rows = [lwRow(), settledRow()];
      state.count = 2;
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("2 match the filter.");
      state.calls = [];
      fireEvent.click(screen.getByLabelText("Hide launch week"));
      await screen.findByLabelText("Select Card 1 Holo");
      expect(screen.getByText("Launch week · day 3")).toBeTruthy();
      await waitFor(() => expect(state.calls).toContain("limit 200"));
      expect(state.calls).not.toContain(OR);
      // Showing launch week counts as a changed filter; Reset restores the default.
      fireEvent.click(button(/Reset filters/));
      await waitFor(() => expect(screen.queryByLabelText("Select Card 1 Holo")).toBeNull());
      expect((screen.getByLabelText("Hide launch week") as HTMLInputElement).checked).toBe(true);
    });

    it("disables Wrong match when a launch-week row is selected; Bad data works on launch week alone", async () => {
      state.rows = [lwRow(), settledRow()];
      state.count = 2;
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("2 match the filter.");
      fireEvent.click(screen.getByLabelText("Hide launch week"));
      fireEvent.click(await screen.findByLabelText("Select Card 2 Holo"));
      expect(button(/^Wrong match…$/).disabled).toBe(false);
      fireEvent.click(screen.getByLabelText("Select Card 1 Holo"));
      expect(button(/^Wrong match…$/).disabled).toBe(true);
      expect(button(/^Wrong match…$/).title).toMatch(/launch-week/);
      expect(button(/^Bad data…$/).disabled).toBe(true);
      fireEvent.click(screen.getByLabelText("Select Card 2 Holo"));
      expect(button(/^Bad data…$/).disabled).toBe(false);
    });

    it("keeps Bad data on a launch-week row, where Wrong match is refused", async () => {
      state.rows = [lwRow()];
      state.count = 1;
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("1 match the filter.");
      fireEvent.click(screen.getByLabelText("Hide launch week"));
      await screen.findByLabelText("Select Card 1 Holo");
      expect(screen.queryByRole("button", { name: "Wrong match" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Bad data" }));
      await waitFor(() => expect(state.rpcCalls).toHaveLength(1));
      expect(state.rpcCalls[0]).toMatchObject({ fn: "review_sold_comp", args: { p_verdict: "bad_data" } });
    });

    it("marks an observed comp that still includes launch-week sales", async () => {
      state.rows = [
        outlierRow(3, "observed", { launch_week_included: true, price_discovery_phase: "discovery", price_discovery_day: 12 }),
        outlierRow(4, "observed", { launch_week_included: false }),
      ];
      state.count = 2;
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("2 match the filter.");
      expect(screen.getAllByTestId("outlier-lw-included")).toHaveLength(1);
      expect(screen.getByText("Discovery · day 12")).toBeTruthy();
    });
  });

  describe("condition gap (20261109000000)", () => {
    const gapRow = () => outlierRow(1, "pricecharting", { likely_cause: "condition_gap", card_name: "Empoleon" });
    const plainRow = () => outlierRow(2, "pricecharting");
    const OR = "or likely_cause.is.null,likely_cause.neq.condition_gap";

    it("hides condition-gap rows by default (server filter + client guard) and shows the facet count", async () => {
      state.facets = [...state.facets, { dimension: "likely_cause", label: "condition_gap", n: 56 }];
      state.rows = [gapRow(), plainRow()];
      state.count = 1;
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("1 match the filter.");
      expect(state.calls).toContain(OR);
      const toggle = (await screen.findByLabelText(/Hide condition gaps \(56\)/)) as HTMLInputElement;
      expect(toggle.checked).toBe(true);
      expect(screen.queryByLabelText("Select Empoleon Holo")).toBeNull();
      expect(screen.queryByTestId("outlier-likely-cause")).toBeNull();
      fireEvent.click(button(/Select all matching \(1\)/));
      expect(screen.getByTestId("outlier-selected-count").textContent).toBe("1 selected");
    });

    it("the toggle shows them with a Likely cause chip, drops the server filter, and bulk actions work on them", async () => {
      state.rows = [gapRow(), plainRow()];
      state.count = 2;
      render(<SoldCompOutlierPanel />, { wrapper });
      await screen.findByText("2 match the filter.");
      state.calls = [];
      fireEvent.click(screen.getByLabelText(/Hide condition gaps/));
      await screen.findByLabelText("Select Empoleon Holo");
      expect(screen.getByTestId("outlier-likely-cause").textContent).toBe("condition gap");
      await waitFor(() => expect(state.calls).toContain("limit 200"));
      expect(state.calls).not.toContain(OR);
      fireEvent.click(button(/Select all matching \(2\)/));
      expect(button(/^Wrong match…$/).disabled).toBe(false);
      fireEvent.click(button(/^Wrong match…$/));
      fireEvent.click(button(/Confirm wrong match \(2\)/));
      await waitFor(() => expect(state.rpcCalls).toHaveLength(1));
      expect(state.rpcCalls[0]).toMatchObject({ fn: "mark_pricecharting_wrong_match_bulk" });
      // Showing condition gaps counts as a changed filter; Reset restores the default.
      fireEvent.click(button(/Reset filters/));
      await waitFor(() => expect(screen.queryByLabelText("Select Empoleon Holo")).toBeNull());
      expect((screen.getByLabelText(/Hide condition gaps/) as HTMLInputElement).checked).toBe(true);
    });
  });
});
