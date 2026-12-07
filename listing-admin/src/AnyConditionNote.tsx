/**
 * The "any condition" note on a pre-2014 PriceCharting sold value
 * (outlier-condition-gap, 20261109000000, option c(a)).
 *
 * Accessible by construction (UI review 2026-12-06): a real <button> — so it
 * is focusable and works on touch — whose explanation is ALWAYS in the DOM as
 * a visually hidden description (aria-describedby), so a screen reader gets it
 * on focus even on a server-rendered public page before hydration. Click / tap
 * / Enter opens the same explanation in the shared AnchoredPopover the trust
 * receipt uses (outside-click / Escape / scroll dismiss via useDismiss).
 *
 * Pure presentational (no Supabase/session imports) — safe for the shared
 * CardPricingPanel and the public SEO pages.
 */
import { useId } from "react";
import { AnchoredPopover, useAnchoredPopover } from "./ui/AnchoredPopover";
import { ANY_CONDITION_TITLE } from "./soldCompSource";

const POPOVER_WIDTH = 280;
const POPOVER_EST_HEIGHT = 120;

export default function AnyConditionNote() {
  const descId = useId();
  const { pos, ref, open, close, isOpen } = useAnchoredPopover({
    width: POPOVER_WIDTH,
    estHeight: POPOVER_EST_HEIGHT,
  });

  const toggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isOpen) {
      close();
      return;
    }
    open(e);
  };

  return (
    <>
      <button
        type="button"
        className="cd-price-source-any-condition"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-describedby={descId}
        data-testid="cd-sold-any-condition"
      >
        any condition
      </button>
      <span id={descId} className="sr-only">
        {ANY_CONDITION_TITLE}
      </span>
      <AnchoredPopover
        pos={pos}
        popRef={ref}
        className="sold-trust-receipt cd-any-condition-popover"
        ariaLabel="Why this price says any condition"
      >
        <p style={{ margin: 0 }}>{ANY_CONDITION_TITLE}</p>
      </AnchoredPopover>
    </>
  );
}
