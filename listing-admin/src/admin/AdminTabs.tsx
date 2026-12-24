import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";

export type AdminTab<Id extends string> = {
  id: Id;
  label: string;
  badge?: ReactNode;
  panel: ReactNode;
};

/**
 * The tabs of /admin. Same keyboard and ARIA behavior as ResearchTabs, but only
 * the active panel is mounted, so the other tabs request nothing.
 */
export default function AdminTabs<Id extends string>({
  tabs,
  active,
  onSelect,
}: {
  tabs: AdminTab<Id>[];
  active: Id;
  onSelect: (id: Id) => void;
}) {
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const next = {
      ArrowRight: (i + 1) % tabs.length,
      ArrowLeft: (i - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onSelect(tabs[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <>
      <div role="tablist" aria-label="Admin sections" className="cd-tabs-list">
        {tabs.map((t, i) => {
          const selected = t.id === active;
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
              aria-controls={selected ? `${baseId}-panel` : undefined}
              tabIndex={selected ? 0 : -1}
              className={`cd-tab${selected ? " cd-tab--active" : ""}`}
              onClick={() => onSelect(t.id)}
              onKeyDown={(e) => onKeyDown(e, i)}
            >
              {t.label}
              {t.badge}
            </button>
          );
        })}
      </div>
      <div
        key={active}
        role="tabpanel"
        id={`${baseId}-panel`}
        aria-labelledby={`${baseId}-tab-${active}`}
        tabIndex={0}
        className="admin-tabpanel"
      >
        {tabs.find((t) => t.id === active)?.panel}
      </div>
    </>
  );
}
