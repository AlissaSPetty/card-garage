import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import CardCollectionFab from "./CardCollectionFab";
import { collectionKey } from "./useCollection";

const CARD_ID = "card-1";

function renderFab(props: Partial<React.ComponentProps<typeof CardCollectionFab>> = {}) {
  const onAdjust = vi.fn();
  render(
    <MemoryRouter>
      <CardCollectionFab
        sessionUserId="u1"
        cardId={CARD_ID}
        finishes={["Normal"]}
        quantities={{}}
        onAdjust={onAdjust}
        {...props}
      />
    </MemoryRouter>,
  );
  return { onAdjust };
}

afterEach(cleanup);

describe("CardCollectionFab", () => {
  it("logged out: clicking opens a sign-in prompt and never adjusts", () => {
    const { onAdjust } = renderFab({ sessionUserId: undefined });
    fireEvent.click(screen.getByRole("button", { name: "Add to collection" }));
    expect(screen.getByText("Sign in to track your collection.")).toBeInTheDocument();
    expect(onAdjust).not.toHaveBeenCalled();
  });

  it("single finish, none owned: shows an add pill that adds the finish", () => {
    const { onAdjust } = renderFab();
    fireEvent.click(screen.getByRole("button", { name: "Add to collection" }));
    expect(onAdjust).toHaveBeenCalledWith("Normal", 1);
  });

  it("single finish, owned: renders a stepper that adds and removes", () => {
    const { onAdjust } = renderFab({
      quantities: { [collectionKey(CARD_ID, "Normal")]: 2 },
    });
    // The count is shown, and the add pill is gone.
    expect(screen.queryByRole("button", { name: "Add to collection" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("2 Normal in collection")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add one Normal to collection" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove one Normal from collection" }));
    expect(onAdjust).toHaveBeenNthCalledWith(1, "Normal", 1);
    expect(onAdjust).toHaveBeenNthCalledWith(2, "Normal", -1);
  });

  it("multiple finishes: opens a per-finish menu and adds the chosen finish", () => {
    const { onAdjust } = renderFab({ finishes: ["Normal", "Reverse Holo"] });
    fireEvent.click(screen.getByRole("button", { name: "Add to collection" }));
    // Menu rows expose a stepper per finish (Reverse Holo shortened for display).
    fireEvent.click(screen.getByRole("button", { name: "Add one Rev. Holo to collection" }));
    expect(onAdjust).toHaveBeenCalledWith("Reverse Holo", 1);
  });

  it("read-only collection: the control is disabled with the reason as a tooltip", () => {
    const { onAdjust } = renderFab({
      canWrite: false,
      writeBlockedReason: "Archived — read only",
    });
    const btn = screen.getByRole("button", { name: /Add to collection/ });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", "Archived — read only");
    fireEvent.click(btn);
    expect(onAdjust).not.toHaveBeenCalled();
  });
});
