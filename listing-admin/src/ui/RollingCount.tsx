import { useState } from "react";

/**
 * A stepper count that rolls like an odometer when it changes: up on an
 * increment, down on a decrement. The first render does not animate.
 *
 * The outgoing number is drawn by CSS (`::before { content: attr(data-prev) }`,
 * with empty alt text), not as a second DOM node, so the accessible text and
 * `getByText` queries only ever see the current value. Styles: the
 * `.cg-roll` block in `styles.css`; disabled under prefers-reduced-motion.
 */
export function RollingCount({ value }: { value: number }) {
  const [roll, setRoll] = useState<{
    value: number;
    prev: number | null;
    dir: "up" | "down" | null;
    n: number;
  }>({ value, prev: null, dir: null, n: 0 });

  // Derive the roll from the prop change during render (React's documented
  // "adjust state when a prop changes" pattern) so the new number never
  // paints un-animated for a frame.
  if (roll.value !== value) {
    setRoll({
      value,
      prev: roll.value,
      dir: value > roll.value ? "up" : "down",
      n: roll.n + 1,
    });
  }

  return (
    <span className="cg-roll">
      <span
        key={roll.n}
        className="cg-roll-digit"
        data-dir={roll.dir ?? undefined}
        data-prev={roll.prev ?? undefined}
      >
        {value}
      </span>
    </span>
  );
}
