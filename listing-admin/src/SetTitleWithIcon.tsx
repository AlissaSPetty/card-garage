/**
 * Shared set-image leaf: a decorative inline set symbol. Renders nothing when
 * the set has no TCGdex image (absence is the normal case — 68 of ~217 sets
 * carry none).
 *
 * `alt="" aria-hidden` on purpose: this sits beside a set NAME that is already
 * the accessible label (e.g. CardDetailPage's set-completion tag), so the
 * image must not introduce a second, redundant accessible name.
 */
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
