import { useMemo } from "react";
import { useSetImages } from "./useSetImages";

/**
 * Shared set-image leaves for the UI-overhaul surfaces.
 *
 * Two rules carried over from the original `useSetImages` call sites
 * (`CatalogGrid`, `SetCompletionBox`, `SetCompletionPanel`):
 *
 *  - **The image is an enrichment, never the label.** Every symbol rendered
 *    beside a set NAME is `alt="" aria-hidden`, so the accessible name of the
 *    heading/link it sits in is unchanged. Only a standalone logo with no
 *    adjacent set text (the SetCompletionBox header) gets a real alt.
 *  - **Absence is the normal case** — 68 of ~217 sets carry no TCGdex image, so
 *    "no entry in the Map" renders nothing at all rather than a broken <img>.
 *
 * `SetTitleWithIcon` calls the hook itself because it is only ever used for a
 * SINGLE set (the Latest hero on `/` and on `/sets`). Anything rendering a LIST
 * of sets must call `useSetImages` once at the list level and pass the resolved
 * urls down — see `SetTileGrid` in `SetsDirectoryPage.tsx` — or the batched,
 * de-duplicated fetch the hook exists for is defeated.
 */

/** Decorative inline set symbol. Renders nothing when the set has no image. */
export function SetSymbol({
  symbolUrl,
  className,
}: {
  symbolUrl?: string;
  className?: string;
}) {
  if (!symbolUrl) return null;
  return (
    <img
      src={symbolUrl}
      alt=""
      aria-hidden
      className={className ? `db-set-symbol ${className}` : "db-set-symbol"}
    />
  );
}

/**
 * The "Latest" hero title: set symbol (when there is one) then the set name.
 * Duplicated verbatim across `HomePage.tsx` and `SetsDirectoryPage.tsx` before
 * this component existed.
 */
export function SetTitleWithIcon({
  cardSet,
  title,
  className = "cg-home-latest-title",
}: {
  /** The `card_set` value — the PK of `pokemon_set_images`. */
  cardSet: string;
  /** Display text (usually `stripSetCodePrefix(cardSet)`). */
  title: string;
  className?: string;
}) {
  const keys = useMemo(() => [cardSet], [cardSet]);
  const symbolUrl = useSetImages(keys).get(cardSet)?.symbolUrl;
  return (
    <h3 className={className}>
      <SetSymbol symbolUrl={symbolUrl} className="cg-home-latest-symbol" />
      {title}
    </h3>
  );
}
