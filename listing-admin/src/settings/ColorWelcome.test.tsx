import type { Session } from "@supabase/supabase-js";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ColorWelcome from "./ColorWelcome";

vi.mock("../HeroFan", () => ({ default: () => null }));

const session = (createdAt: string) =>
  ({ user: { id: "u1", created_at: createdAt } }) as unknown as Session;

function show(s: Session | null, path = "/") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ColorWelcome session={s} />
    </MemoryRouter>,
  );
}

beforeEach(() => localStorage.clear());

describe("first-run colour picker", () => {
  it("is offered to a new account once, and can be closed", () => {
    const now = new Date().toISOString();
    const first = show(session(now));
    fireEvent.click(screen.getByRole("button", { name: "Start collecting" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    first.unmount();
    show(session(now));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays away for an old account, a stored colour and the sign-in pages", () => {
    show(session("2020-01-01T00:00:00Z"));
    expect(screen.queryByRole("dialog")).toBeNull();
    show(session(new Date().toISOString()), "/auth");
    expect(screen.queryByRole("dialog")).toBeNull();
    localStorage.setItem("listing-admin-primary", "aqua");
    show(session(new Date().toISOString()));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
