/**
 * Anchored "sign in to do this" popover for logged-out visitors (public
 * browsing, 2026-07-17). Clicking a personalized control (collection stepper,
 * Import CSV) opens this small dialog at the button instead of yanking the
 * visitor to /auth — they keep their place, and the "Sign in →" link carries
 * the current location as ?next= so they land back here after signing in.
 *
 * Portal/positioning/dismiss pattern mirrors CollectionQuantityStepper's
 * AddPricePopover (portaled to document.body, flips above near the viewport
 * bottom, closes on outside pointerdown / Escape / scroll / resize).
 *
 * Usage: one hook instance per message; render `element` once in the page.
 *   const prompt = useSignInPrompt("Sign in to track your collection.");
 *   <button onClick={prompt.open} />  …  {prompt.element}
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { signInPath } from "./authRedirect";

const PROMPT_WIDTH = 240;
const PROMPT_EST_HEIGHT = 84;

/** The subset of a React MouseEvent the hook needs — keeps callers flexible. */
export type SignInPromptAnchorEvent = {
  currentTarget: Element;
  preventDefault: () => void;
  stopPropagation: () => void;
};

export function useSignInPrompt(message: string): {
  open: (e: SignInPromptAnchorEvent) => void;
  close: () => void;
  element: React.ReactNode;
} {
  const [pos, setPos] = useState<React.CSSProperties | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const location = useLocation();

  const close = useCallback(() => setPos(null), []);

  useEffect(() => {
    if (!pos) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (popRef.current?.contains(ev.target as Node)) return;
      close();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pos, close]);

  const open = useCallback((e: SignInPromptAnchorEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - PROMPT_WIDTH - 8));
    const openUp =
      rect.bottom + PROMPT_EST_HEIGHT > window.innerHeight && rect.top > PROMPT_EST_HEIGHT;
    setPos(
      openUp
        ? { left, bottom: window.innerHeight - rect.top + 6, width: PROMPT_WIDTH }
        : { left, top: rect.bottom + 6, width: PROMPT_WIDTH },
    );
  }, []);

  const element =
    pos != null
      ? createPortal(
          <div
            ref={popRef}
            className="db-price-popover signin-prompt"
            role="dialog"
            aria-label="Sign in required"
            style={pos}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <p className="signin-prompt-message">{message}</p>
            <Link
              to={signInPath(location.pathname + location.search)}
              className="header-nav-link"
              onClick={close}
            >
              Sign in →
            </Link>
          </div>,
          document.body,
        )
      : null;

  return { open, close, element };
}
