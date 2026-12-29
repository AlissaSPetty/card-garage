import { useState, type ReactNode } from "react";
import { binderErrorMessage, useUnarchiveBinder } from "../useBinder";
import type { MyCollection } from "../useMyCollections";
import { countLine } from "./model";
import { CoverThumb, TextAction } from "./parts";
import type { BinderSummaries } from "./useBinderSummaries";

/** Old binders, with Restore for the ones you own. `onOpen` makes the names tappable. */
export function ArchivedBinders({
  userId,
  binders,
  summaries,
  heading,
  onOpen,
}: {
  userId: string;
  binders: readonly MyCollection[];
  summaries: BinderSummaries;
  heading: ReactNode;
  onOpen?: (id: string) => void;
}) {
  const restore = useUnarchiveBinder(userId);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  if (binders.length === 0) return null;
  return (
    <section aria-label="Archived binders">
      {heading}
      <ul className="bn-list">
        {binders.map((b) => {
          const counts = summaries.counts[b.id];
          const busy = restore.isPending && restore.variables === b.id;
          const main = (
            <>
              <CoverThumb name={b.name} cover={summaries.covers[b.id]} />
              <span className="cx-row-main">
                <span className="cx-row-title">{b.name}</span>
                <span className="cx-row-sub">
                  {counts ? countLine(counts) : "Archived"}
                  {b.role !== "owner" && ". Shared with you"}
                </span>
              </span>
            </>
          );
          return (
            <li key={b.id}>
              <div className="cx-row">
                {onOpen ? (
                  <button type="button" className="cx-row--tap bn-open" onClick={() => onOpen(b.id)}>
                    {main}
                  </button>
                ) : (
                  <span className="bn-open">{main}</span>
                )}
                {b.role === "owner" && (
                  <TextAction
                    label={`Restore ${b.name}`}
                    disabled={restore.isPending}
                    onClick={() => {
                      setFailed(null);
                      restore.mutate(b.id, {
                        onError: (e) => setFailed({ id: b.id, message: binderErrorMessage(e) }),
                      });
                    }}
                  >
                    {busy ? "Restoring…" : "Restore"}
                  </TextAction>
                )}
              </div>
              {failed?.id === b.id && (
                <p className="cx-error" role="alert">
                  {failed.message}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
