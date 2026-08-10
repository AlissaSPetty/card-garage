import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "./useDismiss";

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
}: {
  width: number;
  /** Used only to decide whether to flip above the anchor near the viewport bottom. */
  estHeight: number;
  gap?: number;
}) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  // The control that opened the popover, so a second click on it toggles closed
  // via that control's own handler rather than being counted as an outside click.
  const anchorRef = useRef<HTMLElement | null>(null);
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
    [width, estHeight, gap],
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
