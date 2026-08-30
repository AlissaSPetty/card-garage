import { useRef } from "react";
import { render, act } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { useDismiss } from "./useDismiss";

/**
 * Harness that mounts a layer (with an inner <input>) and drives useDismiss.
 * `closeOnScroll` is threaded through so both branches are exercised.
 */
function Harness({
  onDismiss,
  closeOnScroll,
}: {
  onDismiss: () => void;
  closeOnScroll?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useDismiss({ active: true, ref, onDismiss, closeOnScroll });
  return (
    <div ref={ref}>
      <input data-testid="field" />
    </div>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useDismiss", () => {
  it("dismisses on resize when nothing inside the layer is focused", () => {
    const onDismiss = vi.fn();
    render(<Harness onDismiss={onDismiss} />);

    act(() => window.dispatchEvent(new Event("resize")));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("does NOT dismiss on resize while an input inside the layer is focused (mobile keyboard)", () => {
    const onDismiss = vi.fn();
    const { getByTestId } = render(<Harness onDismiss={onDismiss} />);

    // Simulate tapping the price field: focus moves inside the layer, then the
    // virtual keyboard opening fires a window resize.
    act(() => (getByTestId("field") as HTMLInputElement).focus());
    act(() => window.dispatchEvent(new Event("resize")));

    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("does NOT dismiss on scroll while an input inside the layer is focused", () => {
    const onDismiss = vi.fn();
    const { getByTestId } = render(<Harness onDismiss={onDismiss} />);

    act(() => (getByTestId("field") as HTMLInputElement).focus());
    act(() => window.dispatchEvent(new Event("scroll")));

    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("still dismisses on scroll when focus is outside the layer", () => {
    const onDismiss = vi.fn();
    render(<Harness onDismiss={onDismiss} />);

    act(() => window.dispatchEvent(new Event("scroll")));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("does not attach a scroll listener when closeOnScroll is false", () => {
    const onDismiss = vi.fn();
    render(<Harness onDismiss={onDismiss} closeOnScroll={false} />);

    act(() => window.dispatchEvent(new Event("scroll")));
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("dismisses on Escape regardless of inner focus", () => {
    const onDismiss = vi.fn();
    const { getByTestId } = render(<Harness onDismiss={onDismiss} />);

    act(() => (getByTestId("field") as HTMLInputElement).focus());
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("dismisses on outside pointerdown", () => {
    const onDismiss = vi.fn();
    render(<Harness onDismiss={onDismiss} />);

    act(() => document.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
