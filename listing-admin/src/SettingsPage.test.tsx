import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "./SettingsPage";

const state = vi.hoisted(() => ({
  billing: null as Record<string, unknown> | null,
  operator: false,
  canPurchase: true,
}));

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      const data =
        table === "billing_subscriptions"
          ? state.billing
          : { display_name: "Alex", username: null, avatar_url: null, notif_price_alerts: true };
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: () => Promise.resolve({ data, error: null }),
      };
      return chain;
    },
    rpc: () =>
      Promise.resolve({
        data: {
          binders_to_archive: 2,
          private_to_flip: 0,
          alerts_to_delete: 5,
          binders_over_collab_cap: 0,
        },
        error: null,
      }),
    auth: {},
  },
  supabaseUrl: "http://localhost",
}));
vi.mock("./useIsOperator", () => ({
  useIsOperator: () => ({ isOperator: state.operator, isOperatorReady: true }),
}));
vi.mock("./nativePlatform", () => ({ purchasesAllowed: () => state.canPurchase }));

const session = { user: { id: "u1", email: "alex@example.com" } } as Session;

function show(path = "/settings") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <SettingsPage session={session} theme="dark" setTheme={() => {}} onSignOut={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const pro = {
  tier: "seller_pro",
  status: "active",
  stripe_subscription_id: "sub_1",
  current_period_end: "2027-01-04T12:00:00Z",
  had_paid_subscription: true,
};

beforeEach(() => {
  state.billing = null;
  state.operator = false;
  state.canPurchase = true;
});

describe("plan section", () => {
  it("offers the trial to someone who never subscribed", async () => {
    show();
    expect(
      await screen.findByRole("button", { name: "Try it free for 14 days" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Admin/ })).toBeNull();
    expect(screen.queryByText(/weekly|product news/i)).toBeNull();
  });

  it("offers no trial to a past subscriber", async () => {
    state.billing = { ...pro, tier: "free", had_paid_subscription: true };
    show();
    expect(
      await screen.findByRole("button", { name: "Unlock for $12 a month" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/free for 14 days/)).toBeNull();
  });

  it("says only when a paid plan renews", async () => {
    state.billing = pro;
    state.operator = true;
    show();
    expect(await screen.findByText("Your plan renews Jan 4")).toBeInTheDocument();
    expect(screen.queryByText(/archived/)).toBeNull();
    expect(screen.getByRole("link", { name: /Admin/ })).toHaveAttribute("href", "/admin");
  });

  it("lists what would change only after Switch to free", async () => {
    state.billing = pro;
    show("/settings?view=plan");
    fireEvent.click(await screen.findByRole("button", { name: "Switch to free" }));
    const sheet = screen.getByRole("dialog", { name: "Switch to the free plan?" });
    expect(await within(sheet).findByText("2 binders get archived")).toBeInTheDocument();
    expect(within(sheet).getByText("Your 5 price alerts go away")).toBeInTheDocument();
  });

  it("shows no price, trial or Stripe control in the iOS app", async () => {
    state.canPurchase = false;
    const { container } = show();
    expect(await screen.findByText("Active")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\$|trial|unlock|stripe|upgrade|paid plan/i);
  });
});

describe("account actions", () => {
  it("keeps Delete forever off until DELETE is typed", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete account" }));
    const button = screen.getByRole("button", { name: "Delete forever" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), {
      target: { value: "DELETE" },
    });
    expect(button).toBeEnabled();
  });
});
