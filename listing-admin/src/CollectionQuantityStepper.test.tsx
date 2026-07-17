import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CollectionQuantityStepper from "./CollectionQuantityStepper";

describe("CollectionQuantityStepper", () => {
  it("renders the quantity", () => {
    render(
      <CollectionQuantityStepper
        quantity={3}
        onAdjust={() => {}}
        finishLabel="Charizard Holo"
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("3");
  });

  it("fires onAdjust(1) on plus and onAdjust(-1) on minus", () => {
    const onAdjust = vi.fn();
    render(
      <CollectionQuantityStepper
        quantity={2}
        onAdjust={onAdjust}
        finishLabel="Charizard Holo"
      />,
    );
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

  it("disables both buttons when disabled", () => {
    render(
      <CollectionQuantityStepper
        quantity={4}
        onAdjust={() => {}}
        finishLabel="Pikachu Normal"
        disabled
      />,
    );
    expect(
      screen.getByRole("button", { name: "Add one Pikachu Normal to collection" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Remove one Pikachu Normal from collection" }),
    ).toBeDisabled();
  });

  it("routes every button through onRequireAuth when set (logged-out interception)", () => {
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
    fireEvent.click(
      screen.getByRole("button", { name: "Add one Charizard Holo to collection" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove one Charizard Holo from collection" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Log price paid for Charizard Holo" }),
    );
    expect(onRequireAuth).toHaveBeenCalledTimes(3);
    expect(onAdjust).not.toHaveBeenCalled();
    expect(onAddWithPrice).not.toHaveBeenCalled();
    // The price popover must not have opened either.
    expect(screen.queryByRole("dialog", { name: "Log price paid" })).toBeNull();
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
    fireEvent.click(
      screen.getByRole("button", { name: "Add one Pikachu Normal to collection" }),
    );
    expect(outerClick).not.toHaveBeenCalled();
  });
});
