import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "./useDismiss";
import { useIsNarrowViewport } from "../useIsNarrowViewport";

/**
 * The shared "small dialog anchored to the button that opened it" primitive.
 *
 * Two controls hand-rolled the exact same portal + flip-above-near-the-bottom +
 * dismiss dance (the sign-in prompt and the add-price popover); this is that
 * dance in one place. `useAnchoredPopover` owns the open/close state and the
 * position math; `<AnchoredPopover>` portals the box to `document.body` and
 * stops its own clicks from bubbling. Dismissal (outside-click / Escape /
 * scroll / resize) rides on the shared {@link useDismiss} hook.
 */

/** The subset of a React MouseEvent the opener needs — keeps callers flexible. */
export type AnchorEvent = {
  currentTarget: Element;
  preventDefault: () => void;
  stopPropagation: () => void;
};

export function useAnchoredPopover({
  width,
  estHeight,
  gap = 6,
  avoidKeyboard = false,
}: {
  width: number;
  /** Used only to decide whether to flip above the anchor near the viewport bottom. */
  estHeight: number;
  gap?: number;
  /**
   * Set for a popover that contains a text/number/date field. On a phone the
   * virtual keyboard covers the lower ~40% of the screen; a popover anchored to
   * its trigger there hides its own Save/Add buttons behind the keyboard with
   * nothing to scroll to (reported 2026-08-30). When set AND the viewport is
   * narrow, the popover is instead pinned to the top of the screen as a small
   * centered sheet, so its inputs and buttons stay above the keyboard. On
   * desktop (and in non-browser renders) this has no effect — normal anchoring.
   */
  avoidKeyboard?: boolean;
}) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  // The control that opened the popover, so a second click on it toggles closed
  // via that control's own handler rather than being counted as an outside click.
  const anchorRef = useRef<HTMLElement | null>(null);
  const isNarrow = useIsNarrowViewport(900);
  const close = useCallback(() => {
    anchorRef.current = null;
    setPos(null);
  }, []);
  useDismiss({ active: pos != null, ref, onDismiss: close, ignore: anchorRef });

  const open = useCallback(
    (e: AnchorEvent) => {
      e.preventDefault();
      e.stopPropagation();
      anchorRef.current = e.currentTarget as HTMLElement;
      if (avoidKeyboard && isNarrow) {
        // Top-pinned sheet, above the keyboard. maxHeight/scroll are a safety net
        // for tall content; the small lot forms never reach it.
        setPos({
          left: "50%",
          top: 8,
          width: Math.min(width, window.innerWidth - 16),
          transform: "translateX(-50%)",
          maxHeight: "min(60vh, 340px)",
          overflowY: "auto",
        });
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const openUp =
        rect.bottom + estHeight > window.innerHeight && rect.top > estHeight;
      setPos(
        openUp
          ? { left, bottom: window.innerHeight - rect.top + gap, width }
          : { left, top: rect.bottom + gap, width },
      );
    },
    [width, estHeight, gap, avoidKeyboard, isNarrow],
  );

  return { pos, ref, open, close, isOpen: pos != null };
}

export function AnchoredPopover({
  pos,
  popRef,
  className,
  role = "dialog",
  ariaLabel,
  children,
}: {
  pos: CSSProperties | null;
  popRef: React.RefObject<HTMLDivElement | null>;
  className?: string;
  role?: string;
  ariaLabel?: string;
  children: ReactNode;
}) {
  if (!pos) return null;
  return createPortal(
    <div
      ref={popRef}
      className={className}
      role={role}
      aria-label={ariaLabel}
      style={pos}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}
