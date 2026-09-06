import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DowngradeCountdownBanner, {
  daysUntil,
  downgradeEffectSentences,
  type DowngradePreview,
} from "./DowngradeCountdownBanner";
import type { SubscriptionTier } from "./tierConfig";

/**
 * The banner's whole job is knowing when NOT to speak: it must stay silent for
 * a free viewer, for a paid viewer whose renewal is months out, and — the case
 * that matters most — for a paid viewer whose downgrade would change nothing.
 * These pin those three silences plus the two states that do warn, and the
 * copy, which must never assert that the plan is expiring (we don't store
 * `cancel_at_period_end` — see the component header).
 */

const state = vi.hoisted(() => ({
  tier: "seller_pro" as SubscriptionTier,
  tierReady: true,
  billing: null as { status: string | null; current_period_end: string | null } | null,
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

function inDays(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toISOString();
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
  state.billing = { status: "active", current_period_end: inDays(5) };
  state.preview = SOME_EFFECT;
  state.rpcCalls = [];
});

afterEach(cleanup);

describe("DowngradeCountdownBanner", () => {
  it("warns a paid viewer inside the renewal window, listing every effect", async () => {
    renderBanner();
    const banner = await screen.findByRole("status");
    expect(banner.textContent).toContain("2 least-recently-used binders would be archived");
    expect(banner.textContent).toContain("1 private binder would become public");
    expect(banner.textContent).toContain("all 4 of your price alerts would be removed");
    expect(screen.getByRole("link", { name: /manage plan/i })).toHaveAttribute(
      "href",
      "/settings#set-sec-plan",
    );
  });

  it("never asserts the plan is expiring — the wording stays conditional", async () => {
    renderBanner();
    const banner = await screen.findByRole("status");
    expect(banner.textContent).toMatch(/Your plan renews/);
    expect(banner.textContent).toMatch(/If it doesn’t renew|If it doesn't renew/);
    expect(banner.textContent).not.toMatch(/expires|will be archived/i);
  });

  it("stays silent when the downgrade would change nothing", async () => {
    state.preview = NO_EFFECT;
    renderBanner();
    await waitFor(() => expect(state.rpcCalls.length).toBe(1));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("stays silent for a free viewer and never asks the server", async () => {
    state.tier = "free";
    renderBanner();
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(state.rpcCalls).toEqual([]);
  });

  it("stays silent while the tier is still resolving", async () => {
    state.tierReady = false;
    renderBanner();
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(state.rpcCalls).toEqual([]);
  });

  it("stays silent when the renewal is beyond the warning window", async () => {
    state.billing = { status: "active", current_period_end: inDays(40) };
    renderBanner();
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(state.rpcCalls).toEqual([]);
  });

  it("warns a past_due subscriber regardless of the renewal date", async () => {
    state.billing = { status: "past_due", current_period_end: inDays(40) };
    renderBanner();
    const banner = await screen.findByRole("status");
    expect(banner.textContent).toContain("Your last payment didn't go through.");
  });
});

describe("downgradeEffectSentences", () => {
  it("lists effects in the order enforcement applies them", () => {
    expect(
      downgradeEffectSentences({
        binders_to_archive: 1,
        private_to_flip: 2,
        alerts_to_delete: 1,
        binders_over_collab_cap: 3,
      }),
    ).toEqual([
      "3 shared binders over the free collaborator limit would be archived",
      "your 1 least-recently-used binder would be archived",
      "2 private binders would become public",
      "your 1 price alert would be removed",
    ]);
  });

  it("says nothing about a count of zero", () => {
    expect(downgradeEffectSentences(NO_EFFECT)).toEqual([]);
  });
});

describe("daysUntil", () => {
  const now = Date.parse("2026-09-05T00:00:00.000Z");

  it("rounds up, so a date later today still counts as a day away", () => {
    expect(daysUntil("2026-09-05T06:00:00.000Z", now)).toBe(1);
    expect(daysUntil("2026-09-19T00:00:00.000Z", now)).toBe(14);
  });

  it("goes negative once the date has passed", () => {
    expect(daysUntil("2026-09-01T00:00:00.000Z", now)).toBe(-4);
  });

  it("returns null for a missing or unparseable date", () => {
    expect(daysUntil(null, now)).toBeNull();
    expect(daysUntil("not a date", now)).toBeNull();
  });
});
