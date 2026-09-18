import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useActiveCollectionId, writeActiveCollectionId } from "./activeCollection";
import { useMyCollections, type MyCollection } from "./useMyCollections";
import {
  binderErrorMessage,
  useAcceptTransfer,
  useCreateBinder,
  usePendingTransfers,
  useRejectTransfer,
} from "./useBinder";
import { IconPlus } from "./ui";

/**
 * BinderSwitcher — the collection picker inside the header's "My Collection"
 * dropdown.
 *
 * Renders the personal collection, every binder the user is a member of, and a
 * "New binder" affordance. Picking one writes the app-wide active collection id
 * (activeCollection.ts), which broadcasts `cg:active-collection` — already-
 * mounted pages react to that event — AND routes to `/collection` so clicking a
 * binder name always opens that binder's overview page, even when it is already
 * the active one (issue #56: a name is a link users expect to land somewhere).
 *
 * Must only be mounted for a signed-in user: it takes a non-null `Session`
 * rather than branching internally, so `useMyCollections`' useQuery never runs
 * on the logged-out path (the header renders for anon visitors too).
 */

type Props = {
  session: Session;
  /** Called after the user picks a collection — lets the header close its menu. */
  onPicked?: () => void;
};

export default function BinderSwitcher({ session, onPicked }: Props) {
  const userId = session.user.id;
  const navigate = useNavigate();
  const { data, isLoading, error } = useMyCollections(userId);
  const [activeId, setActiveId] = useActiveCollectionId();
  const createBinder = useCreateBinder(userId);

  const { data: pendingTransfers } = usePendingTransfers(userId);
  const acceptTransfer = useAcceptTransfer(userId);
  const rejectTransfer = useRejectTransfer(userId);
  const [transferErrors, setTransferErrors] = useState<Record<string, string>>({});

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("private");
  const [createError, setCreateError] = useState<string | null>(null);

  const personal = useMemo(
    () => data?.find((c) => c.is_default) ?? null,
    [data],
  );

  /**
   * Archived binders are hidden — they're read-only, so making one the active
   * write target is a trap. The one exception is a binder that IS currently
   * active: hiding it would leave the list with nothing highlighted and no way
   * back, so it stays visible, labelled.
   */
  const binders = useMemo<MyCollection[]>(() => {
    if (!data) return [];
    return data
      .filter((c) => !c.is_default && (c.archived_at == null || c.id === activeId))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [data, activeId]);

  /**
   * A null active id means "personal" (the app's default before the user has
   * ever picked), so both spellings highlight the same row. A pointer at a
   * collection we are no longer a member of also lands here once the list has
   * loaded: it is stale, personal is what the rest of the app falls back to
   * (BinderPanelGate renders nothing for an unknown id), and leaving the list
   * with nothing highlighted would say less than the truth, not more.
   */
  const personalActive =
    activeId == null ||
    (personal != null && activeId === personal.id) ||
    (data != null && !data.some((c) => c.id === activeId));

  function pick(id: string | null) {
    setActiveId(id);
    setCreating(false);
    onPicked?.();
    // Open the picked collection's overview page. Runs even when `id` is already
    // active (setActiveId is then a no-op) so clicking the current binder's name
    // still takes the user to /collection rather than doing nothing (issue #56).
    navigate("/collection");
  }

  function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || createBinder.isPending) return;
    setCreateError(null);
    createBinder.mutate(
      { name: trimmed, visibility },
      {
        onSuccess: (newId) => {
          setName("");
          setVisibility("private");
          setCreating(false);
          // Land the user in the binder they just made — creating one and then
          // still writing into the previous collection is the confusing outcome.
          pick(newId);
        },
        onError: (err) => setCreateError(binderErrorMessage(err)),
      },
    );
  }

  return (
    <div className="cg-bs">
      <div className="cg-sh-pop-eyebrow">Collection</div>

      {pendingTransfers && pendingTransfers.length > 0 && (
        <div className="cg-bs-transfers" role="region" aria-label="Pending binder transfers">
          {pendingTransfers.map((t) => {
            const err = transferErrors[t.id];
            const accepting = acceptTransfer.isPending && acceptTransfer.variables === t.id;
            const rejecting = rejectTransfer.isPending && rejectTransfer.variables === t.id;
            const busy = accepting || rejecting;
            return (
              <div key={t.id} className="cg-bs-transfer">
                <p className="cg-bs-transfer-copy">
                  You&apos;ve been offered ownership of{" "}
                  <strong>&ldquo;{t.collection_name}&rdquo;</strong>.
                </p>
                {err && (
                  <p className="cg-bs-note cg-bs-note--error" role="alert">
                    {err}
                  </p>
                )}
                <div className="cg-bs-transfer-actions">
                  <button
                    type="button"
                    className="cg-bs-btn cg-bs-btn--primary"
                    disabled={busy}
                    onClick={() => {
                      setTransferErrors((prev) => ({ ...prev, [t.id]: "" }));
                      acceptTransfer.mutate(t.id, {
                        onSuccess: () => {
                          // Land on the newly-owned binder.
                          writeActiveCollectionId(t.collection_id);
                          onPicked?.();
                        },
                        onError: (e) =>
                          setTransferErrors((prev) => ({
                            ...prev,
                            [t.id]: binderErrorMessage(e),
                          })),
                      });
                    }}
                  >
                    {accepting ? "Accepting…" : "Accept"}
                  </button>
                  <button
                    type="button"
                    className="cg-bs-btn"
                    disabled={busy}
                    onClick={() => {
                      setTransferErrors((prev) => ({ ...prev, [t.id]: "" }));
                      rejectTransfer.mutate(t.id, {
                        onError: (e) =>
                          setTransferErrors((prev) => ({
                            ...prev,
                            [t.id]: binderErrorMessage(e),
                          })),
                      });
                    }}
                  >
                    {rejecting ? "Declining…" : "Decline"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="cg-sh-viewrows">
        <button
          type="button"
          className={`cg-sh-viewrow${personalActive ? " is-selected" : ""}`}
          onClick={() => pick(personal?.id ?? null)}
        >
          <span className="cg-sh-dot" />
          <span className="cg-sh-viewrow-label">My Collection</span>
          {personalActive && <span className="cg-sh-check">✓</span>}
        </button>

        {binders.map((binder) => {
          const isActive = binder.id === activeId;
          const isArchived = binder.archived_at != null;
          return (
            <button
              key={binder.id}
              type="button"
              className={`cg-sh-viewrow${isActive ? " is-selected" : ""}`}
              onClick={() => pick(binder.id)}
            >
              <span className="cg-sh-dot" />
              <span className="cg-sh-viewrow-label">
                {binder.name}
                {isArchived && <span className="cg-bs-tag">Archived</span>}
              </span>
              {isActive && <span className="cg-sh-check">✓</span>}
            </button>
          );
        })}

        {isLoading && binders.length === 0 && (
          <p className="cg-bs-note">Loading binders…</p>
        )}
        {/* A failed read must not look like "you have no binders". */}
        {error != null && (
          <p className="cg-bs-note cg-bs-note--error">Couldn&apos;t load your binders.</p>
        )}
      </div>

      <div className="cg-bs-newrow">
        {creating ? (
          <form className="cg-bs-form" onSubmit={submitCreate}>
            <input
              className="cg-bs-input"
              type="text"
              value={name}
              autoFocus
              maxLength={80}
              placeholder="Binder name"
              aria-label="Binder name"
              onChange={(e) => setName(e.target.value)}
            />
            <div className="cg-bs-visrow" role="group" aria-label="Binder visibility">
              <button
                type="button"
                className={`cg-bs-vis${visibility === "private" ? " is-active" : ""}`}
                aria-pressed={visibility === "private"}
                onClick={() => setVisibility("private")}
              >
                Private
              </button>
              <button
                type="button"
                className={`cg-bs-vis${visibility === "public" ? " is-active" : ""}`}
                aria-pressed={visibility === "public"}
                onClick={() => setVisibility("public")}
              >
                Public
              </button>
            </div>
            {createError && <p className="cg-bs-note cg-bs-note--error">{createError}</p>}
            <div className="cg-bs-formactions">
              <button
                type="submit"
                className="cg-bs-btn cg-bs-btn--primary"
                disabled={name.trim() === "" || createBinder.isPending}
              >
                {createBinder.isPending ? "Creating…" : "Create"}
              </button>
              <button
                type="button"
                className="cg-bs-btn"
                onClick={() => {
                  setCreating(false);
                  setCreateError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button type="button" className="cg-bs-new" onClick={() => setCreating(true)}>
            <IconPlus size={13} aria-hidden />
            <span>New binder</span>
          </button>
        )}
      </div>
    </div>
  );
}
