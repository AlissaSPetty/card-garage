import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CollectionQuantityStepper from "./CollectionQuantityStepper";

function openQuickAdd() {
  fireEvent.click(screen.getByRole("button", { name: /^Quick Add/ }));
}

describe("CollectionQuantityStepper", () => {
  it("shows the quantity on the Quick Add button, closed by default", () => {
    render(
      <CollectionQuantityStepper
        quantity={3}
        onAdjust={() => {}}
        finishLabel="Charizard Holo"
      />,
    );
    expect(screen.getByRole("button", { name: "Quick Add (3)" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows plain 'Quick Add' with no count at zero quantity", () => {
    render(
      <CollectionQuantityStepper
        quantity={0}
        onAdjust={() => {}}
        finishLabel="Pikachu Normal"
      />,
    );
    expect(screen.getByRole("button", { name: "Quick Add" })).toBeInTheDocument();
  });

  it("opens a dropdown with the stepper on Quick Add click; fires onAdjust(1)/(-1)", () => {
    const onAdjust = vi.fn();
    render(
      <CollectionQuantityStepper
        quantity={2}
        onAdjust={onAdjust}
        finishLabel="Charizard Holo"
      />,
    );
    openQuickAdd();
    expect(screen.getByRole("status")).toHaveTextContent("2");
    fireEvent.click(
      screen.getByRole("button", { name: "Add one Charizard Holo to collection" }),
    );
    expect(onAdjust).toHaveBeenLastCalledWith(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Remove one Charizard Holo from collection" }),
    );
    expect(onAdjust).toHaveBeenLastCalledWith(-1);
    expect(onAdjust).toHaveBeenCalledTimes(2);
  });

  it("disables minus at quantity 0 but keeps plus enabled", () => {
    const onAdjust = vi.fn();
    render(
      <CollectionQuantityStepper
        quantity={0}
        onAdjust={onAdjust}
        finishLabel="Pikachu Normal"
      />,
    );
    openQuickAdd();
    const minus = screen.getByRole("button", {
      name: "Remove one Pikachu Normal from collection",
    });
    expect(minus).toBeDisabled();
    fireEvent.click(minus);
    expect(onAdjust).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Add one Pikachu Normal to collection" }),
    ).toBeEnabled();
  });

  it("disables the Quick Add and Add with details buttons when disabled", () => {
    render(
      <CollectionQuantityStepper
        quantity={4}
        onAdjust={() => {}}
        finishLabel="Pikachu Normal"
        onAddWithPrice={() => {}}
        disabled
      />,
    );
    expect(screen.getByRole("button", { name: "Quick Add (4)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add with details" })).toBeDisabled();
  });

  it("routes Quick Add and Add with details through onRequireAuth when set (logged-out interception)", () => {
    const onAdjust = vi.fn();
    const onAddWithPrice = vi.fn();
    const onRequireAuth = vi.fn();
    render(
      <CollectionQuantityStepper
        quantity={2}
        onAdjust={onAdjust}
        finishLabel="Charizard Holo"
        onAddWithPrice={onAddWithPrice}
        onRequireAuth={onRequireAuth}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Quick Add (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "Add with details" }));
    expect(onRequireAuth).toHaveBeenCalledTimes(2);
    expect(onAdjust).not.toHaveBeenCalled();
    expect(onAddWithPrice).not.toHaveBeenCalled();
    // Neither popover should have opened.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not let clicks propagate (tiles live near link/expander handlers)", () => {
    const outerClick = vi.fn();
    render(
      <div onClick={outerClick}>
        <CollectionQuantityStepper
          quantity={1}
          onAdjust={() => {}}
          finishLabel="Pikachu Normal"
        />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Quick Add (1)" }));
    expect(outerClick).not.toHaveBeenCalled();
  });

  it("Add with details button only renders when onAddWithPrice is supplied", () => {
    render(
      <CollectionQuantityStepper
        quantity={1}
        onAdjust={() => {}}
        finishLabel="Pikachu Normal"
      />,
    );
    expect(screen.queryByRole("button", { name: "Add with details" })).toBeNull();
  });

  it("opens the price popover on 'Add with details' click", () => {
    render(
      <CollectionQuantityStepper
        quantity={1}
        onAdjust={() => {}}
        finishLabel="Pikachu Normal"
        onAddWithPrice={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add with details" }));
    expect(screen.getByRole("dialog", { name: "Log price paid" })).toBeInTheDocument();
  });
});

/**
 * `inlineButtons` mode (f50a224, 2026-07-23) — the dashboard grid/compact/list
 * tiles and set-completion cards render a plain − / count / + row instead of
 * the Quick Add dropdown. It shipped untested; these cases cover it.
 */
describe("CollectionQuantityStepper inlineButtons mode", () => {
  function renderInline(over: Partial<Parameters<typeof CollectionQuantityStepper>[0]> = {}) {
    const onAdjust = vi.fn();
    render(
      <CollectionQuantityStepper
        inlineButtons
        quantity={2}
        onAdjust={onAdjust}
        finishLabel="Pikachu Normal"
        {...over}
      />,
    );
    return { onAdjust };
  }

  it("renders − / count / + with no Quick Add button or dropdown", () => {
    renderInline();
    expect(screen.getByRole("button", { name: "Add one Pikachu Normal to collection" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove one Pikachu Normal from collection" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("2");
    expect(screen.queryByRole("button", { name: /Quick Add/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("adjusts by one per click in each direction, immediately", () => {
    const { onAdjust } = renderInline();
    fireEvent.click(screen.getByRole("button", { name: "Add one Pikachu Normal to collection" }));
    expect(onAdjust).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "Remove one Pikachu Normal from collection" }));
    expect(onAdjust).toHaveBeenCalledWith(-1);
    expect(onAdjust).toHaveBeenCalledTimes(2);
  });

  it("disables − at zero quantity but leaves + usable", () => {
    renderInline({ quantity: 0 });
    expect(screen.getByRole("button", { name: "Remove one Pikachu Normal from collection" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add one Pikachu Normal to collection" })).toBeEnabled();
  });

  it("honors disableDecrement, leaving + usable", () => {
    renderInline({ disableDecrement: true });
    expect(screen.getByRole("button", { name: "Remove one Pikachu Normal from collection" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add one Pikachu Normal to collection" })).toBeEnabled();
  });

  it("disables both buttons when disabled", () => {
    renderInline({ disabled: true, quantity: 5 });
    for (const btn of screen.getAllByRole("button")) expect(btn).toBeDisabled();
  });

  it("routes both buttons through onRequireAuth when logged out", () => {
    const onAdjust = vi.fn();
    const onRequireAuth = vi.fn();
    render(
      <CollectionQuantityStepper
        inlineButtons
        quantity={1}
        onAdjust={onAdjust}
        finishLabel="Pikachu Normal"
        onRequireAuth={onRequireAuth}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add one Pikachu Normal to collection" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove one Pikachu Normal from collection" }));
    expect(onRequireAuth).toHaveBeenCalledTimes(2);
    expect(onAdjust).not.toHaveBeenCalled();
  });

  it("does not let clicks propagate to the surrounding tile link", () => {
    const outerClick = vi.fn();
    render(
      <div onClick={outerClick}>
        <CollectionQuantityStepper
          inlineButtons
          quantity={1}
          onAdjust={() => {}}
          finishLabel="Pikachu Normal"
        />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add one Pikachu Normal to collection" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove one Pikachu Normal from collection" }));
    expect(outerClick).not.toHaveBeenCalled();
  });
});
