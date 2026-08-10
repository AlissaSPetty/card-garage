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
import { Link, useLocation } from "react-router-dom";
import { signInPath } from "./authRedirect";
import {
  AnchoredPopover,
  useAnchoredPopover,
  type AnchorEvent,
} from "./ui/AnchoredPopover";

const PROMPT_WIDTH = 240;
const PROMPT_EST_HEIGHT = 84;

/** @deprecated Alias for the shared {@link AnchorEvent}; kept for existing imports. */
export type SignInPromptAnchorEvent = AnchorEvent;

export function useSignInPrompt(message: string): {
  open: (e: AnchorEvent) => void;
  close: () => void;
  element: React.ReactNode;
} {
  const location = useLocation();
  const { pos, ref, open, close } = useAnchoredPopover({
    width: PROMPT_WIDTH,
    estHeight: PROMPT_EST_HEIGHT,
  });

  const element = (
    <AnchoredPopover
      pos={pos}
      popRef={ref}
      className="db-price-popover signin-prompt"
      ariaLabel="Sign in required"
    >
      <p className="signin-prompt-message">{message}</p>
      <Link
        to={signInPath(location.pathname + location.search)}
        className="header-nav-link"
        onClick={close}
      >
        Sign in →
      </Link>
    </AnchoredPopover>
  );

  return { open, close, element };
}
