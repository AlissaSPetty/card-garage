import { Link } from "react-router-dom";
import CardImage from "./CardImage";
import { IconChevronLeft, IconChevronRight } from "./ui/icons";
import { stripTrailingCardNumber, fmtCents } from "./catalogTile";
import { useScrollSnapCarousel } from "./useScrollSnapCarousel";
import { useCollectionQuantities, collectionKey } from "./useCollection";
import { useQuickAdjustLot } from "./useCollectionLots";
import { useSignInPrompt } from "./SignInPrompt";
import CollectionQuantityStepper from "./CollectionQuantityStepper";
import { tcgPriceBadges, type TcgPriceBasis } from "./tcgPriceBasis";

export type TopSetCard = {
  id: string;
  name: string;
  imageUrl: string | null;
  cardNumber: string | null;
  priceCents: number | null;
  /**
   * Basis of `priceCents` (`tcgCardLevelPriceBasis`, `legacy` mapped to null).
   * `low`/`direct` = an asking listing, not a TCGplayer market price — the tile
   * says "Asking" and `rankTopSetCards` ranks it after market-backed cards.
   * Absent = unknown, which is silence (sealed tiles leave it unset).
   */
  priceBasis?: TcgPriceBasis | null;
  /** Collection finishes for quick-add (issue #64); the first is used. Falls
   *  back to "Normal" when absent (e.g. sealed products). */
  finishes?: string[];
  /**
   * The set's release date, for the price-discovery "Price discovery · day N"
   * / "Presale" chip. This carousel features the newest set by construction,
   * so the price on most of its tiles IS a launch-window price — exactly the
   * case the TCG "Asking" badge cannot see (a presale row has a real
   * `market_cents`).
   */
  setReleaseDate?: string | null;
  /** Sealed uses the 45-day window (price-discovery plan PR 1, 2026-12-01) —
   *  no longer suppressed (the 2026-09-22 "sealed measured 1.01×" figure was
   *  n=1 inside the launch-window price freeze; re-measured at 1.5–1.8×). */
  isSealed?: boolean;
};

export function LatestSetCarousel({
  cards,
  setLabel,
  label = "Top cards",
  userId = null,
  collectionId = null,
  binderId = null,
}: {
  cards: TopSetCard[];
  setLabel: string;
  label?: string;
  /** Quick-add wiring (issue #64) — null userId = logged-out (sign-in prompt). */
  userId?: string | null;
  collectionId?: string | null;
  binderId?: string | null;
}) {
  const { viewportRef, page, pageCount, goToPage, onKeyDown } = useScrollSnapCarousel(cards.length);
  const quantitiesQuery = useCollectionQuantities(userId ?? undefined, collectionId);
  // Empty cardId — the card is supplied per-mutation (mirrors PokemonDashboard).
  const quickAdjustLot = useQuickAdjustLot(userId ?? undefined, "", { collectionId, binderId });
  const collectionSignInPrompt = useSignInPrompt("Sign in to track your collection.");
  const stepperRequireAuth = userId ? undefined : collectionSignInPrompt.open;

  return (
    <div className="cg-home-lsc" role="group" aria-label={`${label} in ${setLabel}`}>
      <div className="cg-home-lsc-head">
        <span className="cg-home-lsc-label">{label}</span>
        <div className="cg-home-lsc-nav">
          <button
            type="button"
            className="cg-home-lsc-arrow"
            aria-label="Previous cards"
            disabled={page <= 0}
            onClick={() => goToPage(page - 1)}
          >
            <IconChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="cg-home-lsc-arrow"
            aria-label="Next cards"
            disabled={page >= pageCount - 1}
            onClick={() => goToPage(page + 1)}
          >
            <IconChevronRight size={16} />
          </button>
        </div>
      </div>
      <ul
        className="cg-home-lsc-track"
        ref={viewportRef}
        tabIndex={0}
        aria-label={`${label} in ${setLabel}, page ${page + 1} of ${pageCount}`}
        onKeyDown={onKeyDown}
      >
        {cards.map((c, i) => {
          const finish = c.finishes?.[0] ?? "Normal";
          // Gated on a price: a badge beside an em-dash describes nothing.
          // Up to two: price-discovery/"Presale" and/or "Asking" (tcgPriceBadges).
          const badges =
            c.priceCents != null
              ? tcgPriceBadges(c.priceBasis ?? null, {
                  setReleaseDate: c.setReleaseDate,
                  isSealed: c.isSealed,
                })
              : [];
          return (
            <li key={c.id} className="cg-home-lsc-item">
              <Link to={`/card/${c.id}`} className="cg-home-lsc-link">
                <span className="cg-home-lsc-rank" aria-hidden="true">#{i + 1}</span>
                <span className="cg-home-lsc-art">
                  <CardImage imageUrl={c.imageUrl} name={c.name} seed={c.id} />
                </span>
                <span className="cg-home-lsc-name">
                  {stripTrailingCardNumber(c.name, c.cardNumber)}
                </span>
                {c.cardNumber && (
                  <span className="cg-home-lsc-number">{c.cardNumber}</span>
                )}
                <span className="cg-home-lsc-price">
                  {c.priceCents != null ? fmtCents(c.priceCents) : "—"}
                  {badges.map((b) => (
                    <span
                      key={b.label}
                      className={`tcg-basis-badge tcg-basis-badge--sm${b.variant ? ` tcg-basis-badge--${b.variant}` : ""}`}
                      title={b.title}
                      aria-label={b.label}
                    >
                      {b.shortLabel ?? b.label}
                    </span>
                  ))}
                </span>
              </Link>
              {/* Quick add to collection (issue #64) — outside the Link so a
                  stepper click never navigates the tile. */}
              <div className="cg-home-lsc-quickadd" onClick={(e) => e.stopPropagation()}>
                <CollectionQuantityStepper
                  inlineButtons
                  quantity={quantitiesQuery.data?.[collectionKey(c.id, finish)] ?? 0}
                  finishLabel={`${c.name} ${finish}`}
                  onAdjust={(delta) =>
                    quickAdjustLot.mutate({ cardId: c.id, cardType: finish, delta })
                  }
                  onRequireAuth={stepperRequireAuth}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {collectionSignInPrompt.element}
      {pageCount > 1 && (
        <div className="cg-home-lsc-dots" role="group" aria-label="Carousel pages">
          {Array.from({ length: pageCount }).map((_, i) => (
            <button
              key={i}
              type="button"
              className={`cg-home-lsc-dot${i === page ? " is-active" : ""}`}
              aria-label={`Go to page ${i + 1} of ${pageCount}`}
              aria-current={i === page ? "true" : undefined}
              onClick={() => goToPage(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
