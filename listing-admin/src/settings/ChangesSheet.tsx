import type { ReactNode } from "react";
import { ListRow, Sheet, SkeletonList } from "../ui";
import { FREE_COLLABORATORS, FREE_PRIVATE_BINDERS, type PlanFact } from "./planFacts";
import { useDowngradePreview, type DowngradePreview } from "./useDowngrade";

/** What a drop to free would do, in the order enforcement applies it. */
export function downgradeChanges(preview: DowngradePreview): PlanFact[] {
  const out: PlanFact[] = [];
  const binders = (n: number, kind = "") =>
    n === 1 ? `1 ${kind}binder gets archived` : `${n} ${kind}binders get archived`;

  if (preview.binders_over_collab_cap > 0) {
    out.push({
      title: binders(preview.binders_over_collab_cap, "shared "),
      sub: `Free allows ${FREE_COLLABORATORS} other person in a binder`,
    });
  }
  if (preview.binders_to_archive > 0) {
    out.push({
      title: binders(preview.binders_to_archive),
      sub: "The cards stay in them, but you can’t add more",
    });
  }
  if (preview.private_to_flip > 0) {
    const n = preview.private_to_flip;
    out.push({
      title: n === 1 ? "1 private binder becomes public" : `${n} private binders become public`,
      sub: `Free includes ${FREE_PRIVATE_BINDERS} private binder`,
    });
  }
  if (preview.alerts_to_delete > 0) {
    const n = preview.alerts_to_delete;
    out.push({ title: n === 1 ? "Your price alert goes away" : `Your ${n} price alerts go away` });
  }
  return out;
}

export default function ChangesSheet({
  open,
  onClose,
  userId,
  title,
  sub,
  children,
}: {
  open: boolean;
  onClose: () => void;
  userId: string;
  title: string;
  sub: string;
  /** The buttons. */
  children: ReactNode;
}) {
  const preview = useDowngradePreview(userId, open);
  return (
    <Sheet open={open} onClose={onClose} title={title} sub={sub}>
      {preview.isPending ? (
        <SkeletonList count={3} />
      ) : (
        <>
          {preview.isError && (
            <p className="cx-error" role="alert">
              We couldn’t check your binders and alerts.{" "}
              <button type="button" className="cx-link" onClick={() => void preview.refetch()}>
                Try again
              </button>
            </p>
          )}
          {preview.data &&
            downgradeChanges(preview.data).map((c) => (
              <ListRow key={c.title} title={c.title} sub={c.sub} />
            ))}
          <ListRow title="Value charts and graded prices lock" />
        </>
      )}
      {children}
    </Sheet>
  );
}
