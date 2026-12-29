import { useEffect, type RefObject } from "react";
import { pushLayer } from "./modalLayer";

/**
 * The one place the app's "dismiss this floating layer" behaviour lives.
 *
 * Before this hook the same effect was hand-written in seven places
 * (SignInPrompt, CollectionQuantityStepper's AddPricePopover, NewAlertPopover,
 * SoldTrustMeter, SiteHeader menus, SettingsPage, CardDetailPage) — each
 * wiring outside-pointerdown + Escape + scroll + resize by hand, and each a
 * chance to forget the capture phase or a listener. Route every popover,
 * dropdown and menu through here so they close consistently.
 *
 * While `active`, calls `onDismiss` when the user:
 *   - points down anywhere outside `ref` (pointerdown, capture phase, so it
 *     beats a stopPropagation inside an unrelated handler)
 *   - presses Escape
 *   - scrolls the page (capture — a floating layer anchored to an element is
 *     wrong the instant that element moves) — opt out with `closeOnScroll:false`
 *     for menus that should scroll-follow rather than close
 *   - resizes the window
 *
 * Scroll and resize are guarded so they do NOT dismiss while focus lives inside
 * the layer: on mobile, tapping an input inside a popover (e.g. the price field
 * in the add-with-details flow) opens the virtual keyboard, which resizes the
 * visual viewport and scrolls the field into view — firing resize/scroll. Left
 * unguarded, that closed the popover the instant the keyboard tried to appear,
 * so the field could never be typed into. A real resize/scroll while nothing
 * inside is focused still dismisses; outside-pointerdown and Escape are never
 * guarded (an outside tap blurs the field first, so focus has already left).
 *
 * The layer's own element must be reachable from `ref` so clicks inside it are
 * not treated as "outside". Pass `ignore` (typically the trigger button) so a
 * second click on the control that opened the layer is handled by that
 * control's own toggle instead of being counted as an outside dismiss — without
 * it, pointerdown closes and the click immediately reopens.
 */
export function useDismiss({
  active,
  ref,
  onDismiss,
  closeOnScroll = true,
  ignore,
}: {
  active: boolean;
  ref: RefObject<HTMLElement | null>;
  onDismiss: () => void;
  closeOnScroll?: boolean;
  ignore?: RefObject<HTMLElement | null>;
}): void {
  useEffect(() => {
    if (!active) return;
    const popLayer = pushLayer();
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node;
      if (ref.current?.contains(target)) return;
      if (ignore?.current?.contains(target)) return;
      onDismiss();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onDismiss();
    };
    // Skip dismissal when the resize/scroll is the mobile keyboard opening for
    // an input inside the layer — otherwise the popover closes before it can be
    // typed into (see the header note).
    const onReposition = () => {
      if (ref.current?.contains(document.activeElement)) return;
      onDismiss();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    if (closeOnScroll) window.addEventListener("scroll", onReposition, true);
    window.addEventListener("resize", onReposition);
    return () => {
      popLayer();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      if (closeOnScroll) window.removeEventListener("scroll", onReposition, true);
      window.removeEventListener("resize", onReposition);
    };
  }, [active, ref, onDismiss, closeOnScroll, ignore]);
}
