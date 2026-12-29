import type { ReactNode } from "react";
import { openFeedback } from "../feedback";
import { Btn } from "./Btn";
import { cx } from "./cx";
import { TileGrid } from "./Tiles";

/** Tinted panel for one thing worth knowing. Buttons go in `actions`. */
export function Note({
  title,
  children,
  actions,
  role,
}: {
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  /** "status" or "alert" when it appears after the page has loaded. */
  role?: "status" | "alert";
}) {
  return (
    <div className="cx-note" role={role}>
      {title != null && <p className="cx-note-title">{title}</p>}
      {children != null && <div className="cx-note-body">{children}</div>}
      {actions != null && <div className="cx-note-actions">{actions}</div>}
    </div>
  );
}

/** Nothing here yet: say what goes here and give the one next step. */
export function EmptyState({
  title,
  children,
  action,
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="cx-empty">
      <h2 className="cx-h2">{title}</h2>
      {children != null && <p className="cx-sub">{children}</p>}
      {action}
    </div>
  );
}

/** Something failed to load. Always offers a retry when it can, and a way to tell us. */
export function ErrorState({
  title,
  children,
  onRetry,
}: {
  title: ReactNode;
  children?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="cx-empty" role="alert">
      <h2 className="cx-h2">{title}</h2>
      {children != null && <p className="cx-sub">{children}</p>}
      {onRetry && <Btn onClick={onRetry}>Try again</Btn>}
      <StillStuck />
    </div>
  );
}

/** "Still stuck? Tell us what happened". Opens the feedback sheet. */
export function StillStuck() {
  return (
    <p className="cx-sub">
      Still stuck?{" "}
      <button type="button" className="cx-link" onClick={openFeedback}>
        Tell us what happened
      </button>
    </p>
  );
}

/** One grey block. Give it a height, and a width if it should not fill the row. */
export function Skeleton({
  height,
  width,
  className,
}: {
  height: number | string;
  width?: number | string;
  className?: string;
}) {
  return <span className={cx("cx-skel", className)} style={{ height, width }} aria-hidden="true" />;
}

/** A grid of loading tiles, the same shape as TileGrid. */
export function SkeletonTiles({
  count = 6,
  phoneCols = 3,
  label = "Loading",
}: {
  count?: number;
  phoneCols?: 2 | 3;
  label?: string;
}) {
  return (
    <div role="status">
      <span className="cx-sr">{label}</span>
      <TileGrid phoneCols={phoneCols}>
        {Array.from({ length: count }, (_, i) => (
          <div key={i} aria-hidden="true">
            <span className="cx-skel cx-skel--card" />
            <span className="cx-skel cx-skel--line" />
          </div>
        ))}
      </TileGrid>
    </div>
  );
}

/** Loading list rows, the same height as ListRow. */
export function SkeletonList({ count = 4, label = "Loading" }: { count?: number; label?: string }) {
  return (
    <div role="status">
      <span className="cx-sr">{label}</span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="cx-row" aria-hidden="true">
          <span className="cx-row-main">
            <span className="cx-skel cx-skel--line" />
            <span className="cx-skel cx-skel--line cx-skel--short" />
          </span>
        </div>
      ))}
    </div>
  );
}
