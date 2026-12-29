import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DowngradeCountdownBanner from "./DowngradeCountdownBanner";
import { downgradeChanges } from "./settings/ChangesSheet";
import type { DowngradePreview } from "./settings/useDowngrade";
import type { SubscriptionTier } from "./tierConfig";

/**
 * The notice speaks only when a payment failed. A renewing plan gets nothing,
 * and what would change stays behind "See what changes".
 */

const state = vi.hoisted(() => ({
  tier: "seller_pro" as SubscriptionTier,
  tierReady: true,
  billing: null as { status: string | null } | null,
  preview: null as DowngradePreview | null,
  rpcCalls: [] as Array<{ fn: string; args: unknown }>,
}));

vi.mock("./useSubscriptionTier", () => ({
  useSubscriptionTier: () => ({ tier: state.tier, tierReady: state.tierReady }),
}));

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: () => {
      const settled = Promise.resolve({ data: state.billing, error: null });
      const proxy: unknown = new Proxy(settled, {
        get(target, prop) {
          if (prop === "then" || prop === "catch" || prop === "finally") {
            return (target as never as Record<string, () => void>)[prop as string]!.bind(target);
          }
          return () => proxy;
        },
      });
      return proxy;
    },
    rpc: (fn: string, args: unknown) => {
      state.rpcCalls.push({ fn, args });
      return Promise.resolve({ data: state.preview, error: null });
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

function renderBanner() {
  return render(<DowngradeCountdownBanner userId="user-1" />, { wrapper });
}

const SOME_EFFECT: DowngradePreview = {
  binders_to_archive: 2,
  private_to_flip: 1,
  alerts_to_delete: 4,
  binders_over_collab_cap: 0,
};

const NO_EFFECT: DowngradePreview = {
  binders_to_archive: 0,
  private_to_flip: 0,
  alerts_to_delete: 0,
  binders_over_collab_cap: 0,
};

beforeEach(() => {
  state.tier = "seller_pro";
  state.tierReady = true;
  state.billing = { status: "past_due" };
  state.preview = SOME_EFFECT;
  state.rpcCalls = [];
});

afterEach(cleanup);

describe("DowngradeCountdownBanner", () => {
  it("tells a past_due subscriber, and lists the effects only on tap", async () => {
    renderBanner();
    const banner = await screen.findByRole("status");
    expect(banner.textContent).toContain("Your payment didn’t go through");
    expect(screen.getByRole("button", { name: "Update payment" })).toBeInTheDocument();
    expect(state.rpcCalls).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "See what changes" }));
    const sheet = await screen.findByRole("dialog");
    await within(sheet).findByText("2 binders get archived");
    expect(sheet.textContent).toContain("1 private binder becomes public");
    expect(sheet.textContent).toContain("Your 4 price alerts go away");
    expect(sheet.textContent).not.toMatch(/expires|will be archived/i);
  });

  it.each([
    ["a renewing plan", () => (state.billing = { status: "active" })],
    ["a free viewer", () => (state.tier = "free")],
    ["an unresolved tier", () => (state.tierReady = false)],
  ])("stays silent for %s and never previews a downgrade", async (_name, arrange) => {
    arrange();
    renderBanner();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("status")).toBeNull();
    expect(state.rpcCalls).toEqual([]);
  });
});

describe("downgradeChanges", () => {
  it("lists effects in the order enforcement applies them", () => {
    expect(
      downgradeChanges({
        binders_to_archive: 1,
        private_to_flip: 2,
        alerts_to_delete: 1,
        binders_over_collab_cap: 3,
      }).map((c) => c.title),
    ).toEqual([
      "3 shared binders get archived",
      "1 binder gets archived",
      "2 private binders become public",
      "Your price alert goes away",
    ]);
  });

  it("says nothing about a count of zero", () => {
    expect(downgradeChanges(NO_EFFECT)).toEqual([]);
  });
});
