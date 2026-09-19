/**
 * Floating, persistent "add to collection" control for the card detail page
 * (issue #64). The full My Collection panel lives in the left sidebar and
 * scrolls out of view; this FAB is always reachable while reading the page.
 *
 * It is deliberately scoped to RAW finishes (Normal / Holo / Reverse Holo) —
 * the variant a collector actually picks when adding a card. (The issue's
 * "rare / ultra rare" is a card's fixed *rarity*, not a per-copy choice; the
 * per-copy choice is the finish.) Graded slabs and cost-basis lots stay in the
 * full panel; this control is purely quantity in/out.
 *
 * States:
 *  - logged out → clicking opens an anchored "Sign in →" popover.
 *  - one finish → a single "Add to collection" pill that becomes a −/count/+
 *    stepper once anything is owned.
 *  - many finishes → the pill opens a small menu with a −/count/+ stepper per
 *    finish, so choosing "which variant" is one tap, not a separate screen.
 *
 * Presentational: quantity state and persistence stay in useCollection /
 * useCollectionLots on the parent; the FAB only reports adjustments via
 * `onAdjust`.
 */
import { collectionKey, type CollectionQuantities } from "./useCollection";
import { AnchoredPopover, useAnchoredPopover } from "./ui/AnchoredPopover";
import { useSignInPrompt } from "./SignInPrompt";
import { IconPlus } from "./ui/icons";

function finishLabel(finish: string): string {
  return finish === "Reverse Holo" ? "Rev. Holo" : finish;
}

/** Bookmark glyph — mirrors the header "N owned" badge so the FAB reads as the
 *  same "in your collection" concept. */
function BookmarkGlyph() {
  return (
    <svg width="11" height="13" viewBox="0 0 7 9" fill="currentColor" aria-hidden>
      <path d="M0 0H7V9L3.5 7L0 9Z" />
    </svg>
  );
}

/** The −/count/+ trio, shared by the single-finish pill and the menu rows. */
function FabStepper({
  quantity,
  finish,
  disabled,
  onAdjust,
}: {
  quantity: number;
  finish: string;
  disabled: boolean;
  onAdjust: (finish: string, delta: 1 | -1) => void;
}) {
  return (
    <span className="cd-fab-stepper">
      <button
        type="button"
        className="cd-fab-step cd-fab-step--minus"
        aria-label={`Remove one ${finishLabel(finish)}`}
        disabled={disabled || quantity <= 0}
        onClick={() => onAdjust(finish, -1)}
      >
        −
      </button>
      <span
        className="cd-fab-count tabular-nums"
        role="status"
        aria-live="polite"
        aria-label={`${quantity} ${finishLabel(finish)} in collection`}
      >
        {quantity}
      </span>
      <button
        type="button"
        className="cd-fab-step cd-fab-step--plus"
        aria-label={`Add one ${finishLabel(finish)}`}
        disabled={disabled}
        onClick={() => onAdjust(finish, 1)}
      >
        +
      </button>
    </span>
  );
}

export type CardCollectionFabProps = {
  /** null / undefined = logged out (public browsing). */
  sessionUserId: string | undefined;
  cardId: string;
  /** The card's collection finishes (never empty — collectionStepperFinishes). */
  finishes: string[];
  quantities: CollectionQuantities | undefined;
  onAdjust: (finish: string, delta: 1 | -1) => void;
  /** Collaborative-binder write posture for the active collection. Defaults
   *  open — the personal-collection behaviour, and the safe default while a
   *  binder's membership list is still resolving (see collectionWriteGate.ts). */
  canWrite?: boolean;
  /** Why writes are blocked, e.g. "Archived — read only". */
  writeBlockedReason?: string | null;
};

export default function CardCollectionFab({
  sessionUserId,
  cardId,
  finishes,
  quantities,
  onAdjust,
  canWrite = true,
  writeBlockedReason = null,
}: CardCollectionFabProps) {
  const signInPrompt = useSignInPrompt("Sign in to track your collection.");
  const menu = useAnchoredPopover({ width: 232, estHeight: 44 + finishes.length * 40 });

  if (finishes.length === 0) return null;

  const qtyFor = (finish: string) => quantities?.[collectionKey(cardId, finish)] ?? 0;
  const totalOwned = finishes.reduce((s, f) => s + qtyFor(f), 0);
  const addLabel = "Add to collection";
  const ownedLabel = `${totalOwned} in collection`;

  // ── Logged out ───────────────────────────────────────────────────────────
  if (!sessionUserId) {
    return (
      <div className="cd-collection-fab">
        <button
          type="button"
          className="cd-fab-btn cd-fab-btn--add"
          onClick={(e) => signInPrompt.open(e)}
        >
          <IconPlus size={15} aria-hidden />
          {addLabel}
        </button>
        {signInPrompt.element}
      </div>
    );
  }

  // ── Read-only collection (archived binder) ────────────────────────────────
  if (!canWrite) {
    return (
      <div className="cd-collection-fab">
        <button
          type="button"
          className="cd-fab-btn cd-fab-btn--add"
          disabled
          title={writeBlockedReason ?? undefined}
        >
          <BookmarkGlyph />
          {totalOwned > 0 ? ownedLabel : addLabel}
        </button>
      </div>
    );
  }

  // ── Single finish: a plain pill that becomes a stepper once owned ─────────
  if (finishes.length === 1) {
    const finish = finishes[0];
    const qty = qtyFor(finish);
    return (
      <div className="cd-collection-fab">
        {qty > 0 ? (
          <div className="cd-fab-btn cd-fab-btn--owned">
            <BookmarkGlyph />
            <FabStepper quantity={qty} finish={finish} disabled={false} onAdjust={onAdjust} />
            <span className="cd-fab-owned-label">in collection</span>
          </div>
        ) : (
          <button
            type="button"
            className="cd-fab-btn cd-fab-btn--add"
            onClick={() => onAdjust(finish, 1)}
          >
            <IconPlus size={15} aria-hidden />
            {addLabel}
          </button>
        )}
      </div>
    );
  }

  // ── Multiple finishes: pill opens a small per-finish menu ─────────────────
  return (
    <div className="cd-collection-fab">
      <button
        type="button"
        className={`cd-fab-btn ${totalOwned > 0 ? "cd-fab-btn--owned-pill" : "cd-fab-btn--add"}`}
        aria-haspopup="dialog"
        aria-expanded={menu.isOpen}
        onClick={(e) => (menu.isOpen ? menu.close() : menu.open(e))}
      >
        {totalOwned > 0 ? <BookmarkGlyph /> : <IconPlus size={15} aria-hidden />}
        {totalOwned > 0 ? ownedLabel : addLabel}
      </button>
      <AnchoredPopover
        pos={menu.pos}
        popRef={menu.ref}
        className="db-price-popover cd-fab-menu"
        ariaLabel="Add to collection"
      >
        <div className="cd-fab-menu-title">Add to collection</div>
        {finishes.map((finish) => (
          <div key={finish} className="cd-fab-menu-row">
            <span className="cd-fab-menu-finish">{finishLabel(finish)}</span>
            <FabStepper
              quantity={qtyFor(finish)}
              finish={finish}
              disabled={false}
              onAdjust={onAdjust}
            />
          </div>
        ))}
      </AnchoredPopover>
    </div>
  );
}
