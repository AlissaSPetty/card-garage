import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * What every full-screen layer (Sheet, ArtViewer) needs: focus moves in, Tab
 * stays in, Esc closes the top layer only, the page behind does not scroll, and
 * focus goes back to whatever opened it. Mount the calling component only while
 * the layer is open.
 */
const stack: symbol[] = [];
let locks = 0;

/**
 * Puts a popover or menu on top of the stack while it is open, so one Esc closes
 * it and not the sheet under it. Returns the undo. Used by useDismiss.
 */
export function pushLayer(): () => void {
  const id = Symbol("popover");
  stack.push(id);
  return () => {
    const i = stack.indexOf(id);
    if (i >= 0) stack.splice(i, 1);
  };
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.closest("[hidden],[inert]"),
  );
}

export function useModalLayer(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  { canClose = true }: { canClose?: boolean } = {},
): void {
  // Read during render: a child with autoFocus takes focus before effects run.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = useRef(onClose);
  const closable = useRef(canClose);
  useLayoutEffect(() => {
    close.current = onClose;
    closable.current = canClose;
  });

  useEffect(() => {
    const id = Symbol("layer");
    stack.push(id);
    const root = document.documentElement;
    if (locks++ === 0) {
      // Stop the page shifting sideways when its scrollbar goes away.
      const bar = window.innerWidth - root.clientWidth;
      if (bar > 0) document.body.style.paddingRight = `${bar}px`;
      root.classList.add("cx-locked");
    }
    const panel = ref.current;
    if (panel && !panel.contains(document.activeElement)) {
      (panel.querySelector<HTMLElement>("[data-autofocus]") ?? panel).focus({ preventScroll: true });
    }

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id || !ref.current) return;
      if (e.key === "Escape") {
        if (!closable.current) return;
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== "Tab") return;
      const active = document.activeElement;
      // Focus in a popover portalled over this layer: leave it alone.
      if (active && active !== document.body && !ref.current.contains(active)) return;
      const items = focusables(ref.current);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (active === first || active === ref.current || active === document.body)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || active === document.body)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(id), 1);
      if (--locks === 0) {
        document.body.style.paddingRight = "";
        root.classList.remove("cx-locked");
      }
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [ref, opener]);
}
