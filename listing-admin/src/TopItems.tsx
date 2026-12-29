import { useEffect, useRef, useState } from "react";
import { holdingKey } from "./collection/collectionMetrics";
import HoldingTile from "./collection/HoldingTile";
import { IconChevronLeft, IconChevronRight } from "./ui/icons";
import type { PortfolioLine } from "./usePortfolioValuation";

/** Holdings in a row that swipes; with a mouse, arrows move it a screenful at a time. */
export default function TopItems({ title, lines }: { title: string; lines: readonly PortfolioLine[] }) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ back: false, on: false });

  function measure() {
    const el = row.current;
    if (!el) return;
    const back = el.scrollLeft > 1;
    const on = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((m) => (m.back === back && m.on === on ? m : { back, on }));
  }

  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [lines]);

  function move(by: 1 | -1) {
    const el = row.current;
    if (el) el.scrollBy({ left: by * el.clientWidth * 0.8 });
  }

  // aria-disabled, not disabled: reaching the end must not drop keyboard focus.
  const arrow = (by: 1 | -1, enabled: boolean) => (
    <button
      type="button"
      className="hs-arrow"
      aria-label={by < 0 ? "Previous items" : "Next items"}
      aria-disabled={!enabled}
      onClick={() => enabled && move(by)}
    >
      {by < 0 ? <IconChevronLeft size={22} /> : <IconChevronRight size={22} />}
    </button>
  );

  return (
    <section className="cx-shelf hs-top" aria-labelledby="hs-top">
      <div className="hs-top-head">
        <h2 id="hs-top">{title}</h2>
        {(more.back || more.on) && (
          <div className="hs-arrows">
            {arrow(-1, more.back)}
            {arrow(1, more.on)}
          </div>
        )}
      </div>
      <div className="cx-shelf-row" ref={row} onScroll={measure}>
        {lines.map((line) => (
          <HoldingTile key={holdingKey(line)} line={line} showSet owned showEach showCaveat={false} />
        ))}
      </div>
    </section>
  );
}
