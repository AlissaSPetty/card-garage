import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { AlertSheet, ALERT_LAUNCH_WEEK_HINT } from "./AlertSheet";

const create = vi.fn();
const remove = vi.fn();
const state = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null,
  tier: "seller_pro",
  releaseDate: null as string | null,
  alerts: [] as unknown[],
  graded: [] as unknown[],
  purchases: true,
}));

vi.mock("../supabaseClient", () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          table === "graded_card_sold_summaries"
            ? Promise.resolve({ data: state.graded, error: null })
            : {
                maybeSingle: () =>
                  Promise.resolve({
                    data: {
                      card_number: "4/102",
                      card_set: "Base",
                      rarity: "Holo Rare",
                      image_url: null,
                      tcgplayer_price_cents: 1000,
                      tcgplayer_prices_by_finish: null,
                      set_release_date: state.releaseDate,
                    },
                    error: null,
                  }),
              },
      }),
    }),
  },
}));
vi.mock("./useSessionUser", () => ({ useSessionUser: () => ({ user: state.user, ready: true }) }));
vi.mock("./useTrialAvailable", () => ({ useTrialAvailable: () => false }));
vi.mock("./useAlertCardData", () => ({
  useAlertCardData: () => ({ soldByKey: new Map(), costBasisByKey: new Map(), history: [] }),
}));
vi.mock("./alertsModel", async (orig) => ({
  ...(await orig<typeof import("./alertsModel")>()),
  seriesValuesFor: () => [],
}));
vi.mock("../useAlerts", () => ({
  useUserAlerts: () => ({ data: state.alerts, isPending: false, isError: false, refetch: vi.fn() }),
  useCreateAlert: () => ({ mutateAsync: create, isPending: false }),
  useDeleteAlert: () => ({ mutate: remove }),
}));
vi.mock("../useSubscriptionTier", () => ({
  useSubscriptionTier: () => ({ tier: state.tier, tierReady: true }),
}));
vi.mock("../useIsOperator", () => ({ useIsOperator: () => ({ isOperator: false }) }));
vi.mock("../activeCollection", () => ({ useActiveCollection: () => ({ collection: null }) }));
vi.mock("../useCollectionCapabilities", () => ({ useCollectionCapabilities: () => ({ canWriteAlerts: true }) }));
vi.mock("../collectionWriteGate", () => ({ collectionWriteGate: () => ({ blocked: false }) }));
vi.mock("../nativePlatform", async (orig) => ({
  ...(await orig<typeof import("../nativePlatform")>()),
  purchasesAllowed: () => state.purchases,
}));

const DAY_MS = 24 * 60 * 60 * 1000;
/** UTC calendar date `n` days ago (negative = in the future). */
const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS).toISOString().slice(0, 10);

function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AlertSheet card={{ id: "c1", name: "Charizard" }} open onClose={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const save = () => screen.findByRole("button", { name: "Save alert" });

beforeEach(() => {
  create.mockReset().mockResolvedValue(undefined);
  remove.mockReset();
  Object.assign(state, {
    user: { id: "u1" },
    tier: "seller_pro",
    releaseDate: null,
    alerts: [],
    graded: [],
    purchases: true,
  });
});

describe("AlertSheet: creating", () => {
  it("saves a price alert, and the biggest-movers one when ticked", async () => {
    open();
    await userEvent.type(await screen.findByRole("textbox", { name: "Price" }), "8");
    await userEvent.click(screen.getByRole("checkbox", { name: /24 biggest card movers/ }));
    await userEvent.click(await save());
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[0][0]).toMatchObject({ cardId: "c1", alertKind: "sold_below", thresholdCents: 800 });
    expect(create.mock.calls[1][0]).toMatchObject({ cardId: "c1", alertKind: "hot_mover_enter" });
  });

  it("saves a graded alert with its company and grade", async () => {
    state.graded = [{ grading_company: "PSA", grade: "10", average_price_cents: 90000, median_price_cents: 90000 }];
    open();
    await userEvent.click(await screen.findByRole("button", { name: "PSA 10" }));
    await userEvent.click(screen.getByRole("button", { name: "Rises to" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Price" }), "1200");
    await userEvent.click(await save());
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0]).toMatchObject({
      alertKind: "graded_sold_above",
      thresholdCents: 120000,
      gradingCompany: "PSA",
      grade: "10",
    });
  });

  it("asks for a price rather than saving nothing", async () => {
    open();
    await userEvent.click(await save());
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a price.");
    expect(create).not.toHaveBeenCalled();
  });
});

describe("AlertSheet: who may", () => {
  it("asks a signed-out visitor to sign in", () => {
    state.user = null;
    open();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save alert" })).toBeNull();
  });

  it("shows a free account no form", async () => {
    state.tier = "free";
    open();
    expect(await screen.findByText("Never miss a price")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save alert" })).toBeNull();
  });

  it("in the iPhone app shows a free account no price, trial or upgrade", async () => {
    state.tier = "free";
    state.purchases = false;
    open();
    await waitFor(() => expect(screen.getByText("Part of a paid plan")).toBeInTheDocument());
    expect(document.body.textContent).not.toMatch(/\$12|free for|a month|upgrade|trial/i);
  });

  it("in the iPhone app offers no upgrade at the cap", async () => {
    state.purchases = false;
    state.alerts = Array.from({ length: 25 }, (_, i) => ({ id: `a${i}`, pokemon_card_image_id: "other" }));
    open();
    expect(await screen.findByText(/used all 25 alerts/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "upgrade" })).toBeNull();
  });

  it("stops at the cap", async () => {
    state.alerts = Array.from({ length: 25 }, (_, i) => ({ id: `a${i}`, pokemon_card_image_id: "other" }));
    open();
    expect(await screen.findByText(/used all 25 alerts/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save alert" })).toBeNull();
  });
});

describe("AlertSheet: launch week hint", () => {
  it.each([3, 7, -5])("shows it %i days after release, with saving still on", async (days) => {
    state.releaseDate = daysAgo(days);
    open();
    expect(await save()).toBeEnabled();
    expect(screen.getByText(ALERT_LAUNCH_WEEK_HINT)).toBeInTheDocument();
  });

  it.each([8, null])("hides it for %s", async (days) => {
    state.releaseDate = days == null ? null : daysAgo(days);
    open();
    await save();
    expect(screen.queryByText(ALERT_LAUNCH_WEEK_HINT)).toBeNull();
  });
});
