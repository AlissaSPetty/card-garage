/**
 * BinderSwitcher navigation tests (issue #56).
 *
 * The load-bearing guarantee: clicking a collection/binder name routes to
 * /collection — including when that binder is ALREADY the active one, where
 * setActiveId is a no-op and the old behaviour did nothing at all. React Router
 * is real so navigation actually happens; the data hooks are stubbed.
 */
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import BinderSwitcher from "./BinderSwitcher";
import type { MyCollection } from "./useMyCollections";

const ACTIVE_ID = "binder-active";

const collections: MyCollection[] = [
  { id: "personal-1", name: "My Collection", is_default: true, archived_at: null } as MyCollection,
  { id: ACTIVE_ID, name: "Active Binder", is_default: false, archived_at: null } as MyCollection,
  { id: "binder-other", name: "Other Binder", is_default: false, archived_at: null } as MyCollection,
];

vi.mock("./useMyCollections", () => ({
  useMyCollections: () => ({ data: collections, isLoading: false, error: null }),
}));

// Active collection points at ACTIVE_ID so we can exercise the "already active"
// path — clicking it must still navigate.
vi.mock("./activeCollection", () => ({
  useActiveCollectionId: () => [ACTIVE_ID, vi.fn()] as const,
  writeActiveCollectionId: vi.fn(),
}));

vi.mock("./useBinder", () => ({
  binderErrorMessage: (e: unknown) => String(e),
  useCreateBinder: () => ({ mutate: vi.fn(), isPending: false }),
  usePendingTransfers: () => ({ data: [] }),
  useAcceptTransfer: () => ({ mutate: vi.fn(), isPending: false, variables: undefined }),
  useRejectTransfer: () => ({ mutate: vi.fn(), isPending: false, variables: undefined }),
}));

vi.mock("./ui", () => ({
  IconPlus: () => null,
}));

const session = { user: { id: "user-1" } } as unknown as Session;

function Harness() {
  return (
    <MemoryRouter initialEntries={["/deals"]}>
      <BinderSwitcher session={session} />
      <Routes>
        <Route path="*" element={<PathReadout />} />
      </Routes>
    </MemoryRouter>
  );
}

function PathReadout() {
  const location = useLocation();
  return <div data-testid="path">{location.pathname}</div>;
}

describe("BinderSwitcher navigation", () => {
  it("navigates to /collection when a different binder name is clicked", () => {
    render(<Harness />);
    expect(screen.getByTestId("path").textContent).toBe("/deals");
    fireEvent.click(screen.getByText("Other Binder"));
    expect(screen.getByTestId("path").textContent).toBe("/collection");
  });

  it("navigates to /collection even when the active binder's name is clicked", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("Active Binder"));
    expect(screen.getByTestId("path").textContent).toBe("/collection");
  });

  it("navigates to /collection when the personal collection is clicked", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("My Collection"));
    expect(screen.getByTestId("path").textContent).toBe("/collection");
  });
});
