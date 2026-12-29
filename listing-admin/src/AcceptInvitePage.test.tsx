import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import AcceptInvitePage from "./AcceptInvitePage";
import { ToastProvider } from "./toast";

const rpc = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());
vi.mock("./supabaseClient", () => ({
  supabase: {
    rpc,
    auth: { signOut },
    from: () => {
      const b: Record<string, unknown> = {
        maybeSingle: () => Promise.resolve({ data: { name: "Base Set hunt" }, error: null }),
      };
      b.select = b.eq = () => b;
      return b;
    },
  },
}));

const alex = { user: { id: "me", email: "alex@example.com" } } as unknown as Session;
const NEXT = `/auth?next=${encodeURIComponent("/accept-invite?token=tok")}`;

function Where() {
  const l = useLocation();
  return <p data-testid="at">{l.pathname + l.search}</p>;
}
function show(session: Session | null, path = "/accept-invite?token=tok") {
  render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/accept-invite" element={<AcceptInvitePage session={session} />} />
              <Route path="*" element={<Where />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

beforeEach(() => {
  rpc.mockReset();
  signOut.mockReset().mockResolvedValue({ error: null });
});

describe("AcceptInvitePage", () => {
  it("signed out: keeps the token through sign-in and does not redeem it", () => {
    show(null);
    expect(screen.getByRole("link", { name: "Create an account or log in" })).toHaveAttribute("href", NEXT);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("signed in: redeems once and lands in the collection", async () => {
    rpc.mockResolvedValue({ data: "b1", error: null });
    show(alex);
    expect(await screen.findByTestId("at")).toHaveTextContent("/collection");
    expect(screen.getByText("You’ve joined Base Set hunt")).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["ZB050", "This invitation has expired"],
    ["ZB051", "This invitation is for another email"],
    ["ZB052", "You’re already in this binder"],
    ["ZB067", "This binder is full"],
  ])("%s says %s, with no retry", async (code, title) => {
    rpc.mockResolvedValue({ data: null, error: { code, message: "raw" } });
    show(alex);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    expect(screen.queryByText("raw")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("switching accounts signs out and comes back to the same invitation", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "ZB051", message: "raw" } });
    show(alex);
    expect(await screen.findByText(/signed in as alex@example.com/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Switch accounts" }));
    expect(await screen.findByTestId("at")).toHaveTextContent(NEXT);
    expect(signOut).toHaveBeenCalled();
  });

  it("offers another try only when the server never answered", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch" } });
    show(alex);
    rpc.mockResolvedValueOnce({ data: "b1", error: null });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByTestId("at")).toHaveTextContent("/collection"));
  });

  it("explains a link with no token", () => {
    show(null, "/accept-invite");
    expect(screen.getByRole("heading", { level: 1, name: "This link is incomplete" })).toBeInTheDocument();
  });
});
