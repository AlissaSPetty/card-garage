import { forwardRef, type SelectHTMLAttributes } from "react";

/**
 * The app's one dropdown element — a real native `<select>` (keyboard, mobile
 * pickers and form semantics all come free) carrying the `cg-select` class.
 *
 * The browser's own arrow sat flush against the right border and its inset
 * differed per browser, so `cg-select` (styles.css, end of file) swaps it for a
 * drawn chevron inset from the right edge, with matching right padding so the
 * option text never runs under it. The chevron is a per-theme data-URI token
 * (`--cg-select-chevron`), so dark mode needs nothing here.
 *
 * Deliberately NO wrapper element: every caller's existing layout rules
 * (`.sp-filter-bar .db-filter-field select`, `.cd-alert-sentence
 * select.cd-lot-input`, …) keep matching the same `<select>` they always did.
 * Pass `className` for the surface's own styling; it is appended.
 *
 * Use this instead of a raw `<select>` — ui/Select.test.tsx fails the build on
 * a raw one anywhere in src/.
 */
export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, ...rest },
  ref,
) {
  return <select ref={ref} className={className ? `cg-select ${className}` : "cg-select"} {...rest} />;
});
