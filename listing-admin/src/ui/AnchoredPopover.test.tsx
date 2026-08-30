import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { useAnchoredPopover } from "./AnchoredPopover";

/** A minimal AnchorEvent whose currentTarget is a real, laid-out-ish element. */
function makeEvent() {
  const el = document.createElement("button");
  document.body.appendChild(el);
  return { currentTarget: el, preventDefault: () => {}, stopPropagation: () => {} };
}

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches,
    media,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useAnchoredPopover — avoidKeyboard", () => {
  it("pins to the top of the viewport on a narrow screen when avoidKeyboard is set", () => {
    stubMatchMedia(true); // narrow / mobile
    const { result } = renderHook(() =>
      useAnchoredPopover({ width: 230, estHeight: 110, avoidKeyboard: true }),
    );

    act(() => result.current.open(makeEvent()));

    const pos = result.current.pos!;
    // Top-pinned centered sheet, above the keyboard — not anchored to the trigger.
    expect(pos).toMatchObject({ top: 8, left: "50%", transform: "translateX(-50%)" });
    expect(pos.overflowY).toBe("auto");
    expect(pos.bottom).toBeUndefined();
  });

  it("stays anchored to the trigger on a narrow screen when avoidKeyboard is NOT set", () => {
    stubMatchMedia(true);
    const { result } = renderHook(() =>
      useAnchoredPopover({ width: 110, estHeight: 44 }),
    );

    act(() => result.current.open(makeEvent()));

    const pos = result.current.pos!;
    expect(pos.left).not.toBe("50%");
    expect(pos.transform).toBeUndefined();
    // Anchored popovers carry a numeric top or bottom offset.
    expect(typeof pos.top === "number" || typeof pos.bottom === "number").toBe(true);
  });

  it("stays anchored on a wide screen even when avoidKeyboard is set", () => {
    stubMatchMedia(false); // desktop
    const { result } = renderHook(() =>
      useAnchoredPopover({ width: 230, estHeight: 110, avoidKeyboard: true }),
    );

    act(() => result.current.open(makeEvent()));

    const pos = result.current.pos!;
    expect(pos.left).not.toBe("50%");
    expect(pos.transform).toBeUndefined();
  });
});
