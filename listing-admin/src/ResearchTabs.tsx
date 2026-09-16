import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export type ResearchTab = {
  /** Stable slug used to wire tab ↔ panel ids. */
  id: string;
  label: string;
  panel: ReactNode;
};

export type ResearchTabsProps = {
  tabs: ResearchTab[];
  /** aria-label for the tablist. */
  label?: string;
};

/**
 * Accessible tabbed disclosure for the card-detail research sections
 * (Price history / Sales / Grading — D16). Implements the WAI-ARIA tabs
 * pattern: roving tabindex, Left/Right/Home/End arrow navigation, aria-selected
 * + aria-controls/id association, and visible focus (styling in styles.css).
 *
 * All panels stay mounted (only the inactive ones carry `hidden`) so a panel's
 * own data fetch — e.g. PriceHistoryChart — runs once, not on every tab switch.
 * `hidden` also removes an inactive panel from the accessibility tree, so a
 * screen reader only ever sees the selected panel's content.
 */
export default function ResearchTabs({ tabs, label = "Card research" }: ResearchTabsProps) {
  const [active, setActive] = useState(0);
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Sealed products drop the Grading tab, so the array can shrink under us —
  // never index past the end.
  const activeIndex = Math.min(active, tabs.length - 1);

  const focusTab = (idx: number) => {
    setActive(idx);
    tabRefs.current[idx]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next != null) {
      e.preventDefault();
      focusTab(next);
    }
  };

  return (
    <div className="cd-research">
      <div role="tablist" aria-label={label} className="cd-tabs-list">
        {tabs.map((t, i) => {
          const selected = i === activeIndex;
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${t.id}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              className={`cd-tab${selected ? " cd-tab--active" : ""}`}
              onClick={() => setActive(i)}
              onKeyDown={(e) => onKeyDown(e, i)}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {tabs.map((t, i) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`${baseId}-panel-${t.id}`}
          aria-labelledby={`${baseId}-tab-${t.id}`}
          hidden={i !== activeIndex}
          tabIndex={0}
          className="cd-tabpanel"
        >
          {t.panel}
        </div>
      ))}
    </div>
  );
}
