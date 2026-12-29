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
import { Btn, Field, IconCheck, IconPlus, Note, Segmented } from "./ui";

/**
 * BinderSwitcher — the binder list inside the header's "Your binders" sheet.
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
  /** Called after the user picks a collection — lets the header close its sheet. */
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

  const visibilityOptions = [
    { value: "private", label: "Private" },
    { value: "public", label: "Public" },
  ] as const;

  return (
    <div className="cx-bs">
      {pendingTransfers && pendingTransfers.length > 0 && (
        <div role="region" aria-label="Pending binder transfers">
          {pendingTransfers.map((t) => {
            const err = transferErrors[t.id];
            const accepting = acceptTransfer.isPending && acceptTransfer.variables === t.id;
            const rejecting = rejectTransfer.isPending && rejectTransfer.variables === t.id;
            const busy = accepting || rejecting;
            const fail = (e: unknown) =>
              setTransferErrors((prev) => ({ ...prev, [t.id]: binderErrorMessage(e) }));
            return (
              <Note
                key={t.id}
                title={<>You&apos;ve been offered &ldquo;{t.collection_name}&rdquo;.</>}
                actions={
                  <>
                    <Btn
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setTransferErrors((prev) => ({ ...prev, [t.id]: "" }));
                        acceptTransfer.mutate(t.id, {
                          onSuccess: () => {
                            // Land on the newly-owned binder.
                            writeActiveCollectionId(t.collection_id);
                            onPicked?.();
                          },
                          onError: fail,
                        });
                      }}
                    >
                      {accepting ? "Accepting…" : "Accept"}
                    </Btn>
                    <Btn
                      size="sm"
                      variant="quiet"
                      disabled={busy}
                      onClick={() => {
                        setTransferErrors((prev) => ({ ...prev, [t.id]: "" }));
                        rejectTransfer.mutate(t.id, { onError: fail });
                      }}
                    >
                      {rejecting ? "Declining…" : "Decline"}
                    </Btn>
                  </>
                }
              >
                You&apos;d become the owner.
                {err && (
                  <p className="cx-error" role="alert">
                    {err}
                  </p>
                )}
              </Note>
            );
          })}
        </div>
      )}

      <div>
        <BinderRow
          name="My Collection"
          sub="Just you"
          active={personalActive}
          onClick={() => pick(personal?.id ?? null)}
        />
        {binders.map((binder) => (
          <BinderRow
            key={binder.id}
            name={binder.name}
            sub={binderSub(binder)}
            active={binder.id === activeId}
            onClick={() => pick(binder.id)}
          />
        ))}
        {isLoading && binders.length === 0 && <p className="cx-hint">Loading binders…</p>}
        {/* A failed read must not look like "you have no binders". */}
        {error != null && <p className="cx-error">Couldn&apos;t load your binders.</p>}
      </div>

      {creating ? (
        <form onSubmit={submitCreate}>
          <Field
            label="Binder name"
            value={name}
            autoFocus
            maxLength={80}
            placeholder="Shiny hunt"
            onChange={(e) => setName(e.target.value)}
          />
          <Segmented
            label="Binder visibility"
            options={visibilityOptions}
            value={visibility}
            onChange={setVisibility}
          />
          {createError && (
            <p className="cx-error" role="alert">
              {createError}
            </p>
          )}
          <Btn type="submit" block disabled={name.trim() === ""} busy={createBinder.isPending}>
            {createBinder.isPending ? "Making it…" : "Make binder"}
          </Btn>
          <Btn
            variant="quiet"
            block
            onClick={() => {
              setCreating(false);
              setCreateError(null);
            }}
          >
            Cancel
          </Btn>
        </form>
      ) : (
        <button type="button" className="cx-link cx-bs-new" onClick={() => setCreating(true)}>
          <IconPlus size={24} aria-hidden />
          New binder
        </button>
      )}
    </div>
  );
}

function binderSub(b: MyCollection): string {
  if (b.archived_at != null) return "Archived, read only";
  if (b.role === "collaborator") return "Shared with you, you can add cards";
  return b.visibility === "public" ? "Anyone with the link can see it" : "Private";
}

function BinderRow({
  name,
  sub,
  active,
  onClick,
}: {
  name: string;
  sub: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="cx-row cx-row--tap" aria-pressed={active} onClick={onClick}>
      <span className="cx-row-main">
        <span className="cx-row-title">{name}</span>
        <span className="cx-row-sub">{sub}</span>
      </span>
      {active && (
        <span className="cx-tick" aria-hidden="true">
          <IconCheck size={17} strokeWidth={3.4} />
        </span>
      )}
    </button>
  );
}
