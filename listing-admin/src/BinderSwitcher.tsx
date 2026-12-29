import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useActiveCollectionId, writeActiveCollectionId } from "./activeCollection";
import { useTrialAvailable } from "./alerts/useTrialAvailable";
import { ArchivedBinders } from "./binders/ArchivedBinders";
import { binderUsage, countLine, peopleLine, personName, possessive } from "./binders/model";
import { NewBinderSheet } from "./binders/NewBinderSheet";
import { CoverThumb, SheetCount } from "./binders/parts";
import { useBinderSummaries, type BinderSummaries } from "./binders/useBinderSummaries";
import { purchasesAllowed } from "./nativePlatform";
import { COLLECTION_CAP_BY_TIER } from "./tierConfig";
import {
  binderErrorMessage,
  useAcceptTransfer,
  useArchiveBinder,
  usePendingTransfers,
  useRejectTransfer,
  type PendingTransfer,
} from "./useBinder";
import { useMyCollections, type MyCollection } from "./useMyCollections";
import { useSubscriptionTier } from "./useSubscriptionTier";
import {
  Btn,
  ConfirmSheet,
  IconCheck,
  IconPlus,
  Note,
  Sheet,
  SkeletonList,
  Unlock,
} from "./ui";
import "./binders.css";

/**
 * The binder list inside the header's "Your binders" sheet.
 *
 * Picking one writes the app-wide active collection id (activeCollection.ts),
 * which already-mounted pages react to, AND goes to `/collection`, so a binder's
 * name always lands on that binder even when it is already the active one
 * (issue #56).
 *
 * Mount only for a signed-in user, so `useMyCollections` never runs signed out.
 */

type Props = {
  session: Session;
  /** Called after a collection is picked, so the header can close its sheet. */
  onPicked?: () => void;
};

export default function BinderSwitcher({ session, onPicked }: Props) {
  const userId = session.user.id;
  const navigate = useNavigate();
  const { data, isLoading, error, refetch } = useMyCollections(userId);
  const [activeId, setActiveId] = useActiveCollectionId();
  const { tier, tierReady } = useSubscriptionTier(userId);
  const trialAvailable = useTrialAvailable(userId);
  const summaries = useBinderSummaries(userId, data);
  const { data: pendingTransfers } = usePendingTransfers(userId);

  // A nightly job settles the ones that ran out; until then they can't be accepted.
  const offers = (pendingTransfers ?? []).filter((t) => Date.parse(t.expires_at) > Date.now());

  const [creating, setCreating] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const usage = useMemo(() => binderUsage(data, tier), [data, tier]);
  const personal = useMemo(() => data?.find((c) => c.is_default) ?? null, [data]);
  const { binders, archived } = useMemo(() => {
    const shared = (data ?? [])
      .filter((c) => !c.is_default)
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      binders: shared.filter((c) => c.archived_at == null),
      archived: shared.filter((c) => c.archived_at != null),
    };
  }, [data]);

  /**
   * A null active id means "personal", and so does a pointer at a binder we are
   * no longer in: personal is what the rest of the app falls back to.
   */
  const personalActive =
    activeId == null ||
    (personal != null && activeId === personal.id) ||
    (data != null && !data.some((c) => c.id === activeId));

  function pick(id: string | null) {
    setActiveId(id);
    setCreating(false);
    onPicked?.();
    navigate("/collection");
  }

  // Unknown until both reads land: never show a paid account the free limit.
  const limitKnown = data != null && tierReady;
  const full = limitKnown && usage.full;

  return (
    <div className="bn-switcher">
      {full && (
        <SheetCount>
          {usage.used} of {usage.cap} used
        </SheetCount>
      )}

      {offers.map((t) => (
        <TransferOffer
          key={t.id}
          userId={userId}
          transfer={t}
          from={summaries.members[t.collection_id]?.find((m) => m.user_id === t.from_user)}
          onAccepted={onPicked}
        />
      ))}

      <BinderRow
        name="My Collection"
        sub={joinLine(personal && summaries.counts[personal.id], "Just you")}
        cover={personal ? summaries.covers[personal.id] : undefined}
        active={personalActive}
        onClick={() => pick(personal?.id ?? null)}
      />
      {binders.map((b) => (
        <BinderRow
          key={b.id}
          name={b.name}
          sub={joinLine(summaries.counts[b.id], whoLine(b, summaries, userId))}
          cover={summaries.covers[b.id]}
          active={b.id === activeId}
          onClick={() => pick(b.id)}
        />
      ))}
      {isLoading && !data && <SkeletonList count={2} label="Loading your binders" />}
      {/* A failed read must not look like "you have no binders". */}
      {error != null && (
        <Note
          role="alert"
          title="Your binders didn’t load"
          actions={
            <Btn size="sm" onClick={() => void refetch()}>
              Try again
            </Btn>
          }
        />
      )}

      {full ? (
        <LimitReached
          used={usage.used}
          cap={usage.cap}
          paid={usage.paid}
          trialAvailable={trialAvailable}
          onArchive={() => setArchiving(true)}
        />
      ) : (
        <button type="button" className="cx-link bn-new" onClick={() => setCreating(true)}>
          <IconPlus size={24} aria-hidden />
          New binder
        </button>
      )}

      <ArchivedBinders
        userId={userId}
        binders={archived}
        summaries={summaries}
        heading={<h3>Archived binders</h3>}
        onOpen={pick}
      />

      <NewBinderSheet
        open={creating}
        userId={userId}
        usage={usage}
        trialAvailable={trialAvailable}
        onClose={() => setCreating(false)}
        // Land in the new binder, or the next card goes into the old one.
        onCreated={pick}
      />
      <ArchivePicker
        open={archiving}
        userId={userId}
        binders={binders.filter((b) => b.role === "owner")}
        summaries={summaries}
        onClose={() => setArchiving(false)}
      />
    </div>
  );
}

function joinLine(counts: Parameters<typeof countLine>[0] | null | undefined, who: string): string {
  return counts ? `${countLine(counts)}${who && `. ${who}`}` : who;
}

function whoLine(b: MyCollection, summaries: BinderSummaries, userId: string): string {
  const members = summaries.members[b.id];
  if (b.role === "owner") return members ? peopleLine(members, userId) : "";
  const owner = members?.find((m) => m.role === "owner");
  return owner ? `${possessive(personName(owner))} binder, you can add cards` : "Shared with you";
}

function BinderRow({
  name,
  sub,
  cover,
  active,
  onClick,
}: {
  name: string;
  sub: string;
  cover?: BinderSummaries["covers"][string];
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="cx-row cx-row--tap" aria-pressed={active} onClick={onClick}>
      <CoverThumb name={name} cover={cover} />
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

function TransferOffer({
  userId,
  transfer: t,
  from,
  onAccepted,
}: {
  userId: string;
  transfer: PendingTransfer;
  from?: Parameters<typeof personName>[0];
  onAccepted?: () => void;
}) {
  const accept = useAcceptTransfer(userId);
  const reject = useRejectTransfer(userId);
  const busy = accept.isPending || reject.isPending;
  const err = accept.error ?? reject.error;
  return (
    <Note
      title={
        from
          ? `${personName(from)} wants to give you “${t.collection_name}”.`
          : `You’ve been offered “${t.collection_name}”.`
      }
      actions={
        <>
          <Btn
            size="sm"
            disabled={busy}
            onClick={() => {
              reject.reset();
              accept.mutate(t.id, {
                onSuccess: () => {
                  writeActiveCollectionId(t.collection_id);
                  onAccepted?.();
                },
              });
            }}
          >
            {accept.isPending ? "Accepting…" : "Accept"}
          </Btn>
          <Btn
            size="sm"
            variant="quiet"
            className="bn-plain"
            disabled={busy}
            onClick={() => {
              accept.reset();
              reject.mutate(t.id);
            }}
          >
            {reject.isPending ? "Declining…" : "Decline"}
          </Btn>
        </>
      }
    >
      You’d become the owner.
      {err != null && (
        <p className="cx-error" role="alert">
          {binderErrorMessage(err)}
        </p>
      )}
    </Note>
  );
}

function LimitReached({
  used,
  cap,
  paid,
  trialAvailable,
  onArchive,
}: {
  used: number;
  cap: number;
  paid: boolean;
  trialAvailable: boolean;
  onArchive: () => void;
}) {
  const paidCap = COLLECTION_CAP_BY_TIER.seller_pro;
  if (paid || !purchasesAllowed()) {
    return (
      <Note
        title={`You’ve used all ${cap} binders.`}
        actions={
          <Btn size="sm" onClick={onArchive}>
            Choose one to archive
          </Btn>
        }
      >
        Archive one to make room. The cards stay in it.
      </Note>
    );
  }
  return (
    <>
      <Unlock title={`Room for ${paidCap - used} more binders`} trialAvailable={trialAvailable}>
        Go from {cap} to {paidCap}. Keep as many private as you like, and invite as many people as you
        like.
      </Unlock>
      <Btn variant="quiet" block onClick={onArchive}>
        Archive one to make room
      </Btn>
    </>
  );
}

function ArchivePicker({
  open,
  userId,
  binders,
  summaries,
  onClose,
}: {
  open: boolean;
  userId: string;
  binders: MyCollection[];
  summaries: BinderSummaries;
  onClose: () => void;
}) {
  const archive = useArchiveBinder(userId);
  const [chosen, setChosen] = useState<MyCollection | null>(null);
  return (
    <>
      <Sheet
        open={open && chosen == null}
        onClose={onClose}
        title="Which one?"
        sub="Archiving keeps the cards, but no one can add more until you restore it."
      >
        {binders.map((b) => (
          <BinderRow
            key={b.id}
            name={b.name}
            sub={joinLine(summaries.counts[b.id], whoLine(b, summaries, userId))}
            cover={summaries.covers[b.id]}
            onClick={() => {
              archive.reset();
              setChosen(b);
            }}
          />
        ))}
        <Btn variant="quiet" block onClick={onClose}>
          Cancel
        </Btn>
      </Sheet>
      <ConfirmSheet
        open={open && chosen != null}
        title={`Archive ${chosen?.name}?`}
        body="Nothing gets deleted. No one can add or remove cards until you restore it."
        confirmLabel="Archive it"
        busyLabel="Archiving…"
        busy={archive.isPending}
        error={archive.error ? binderErrorMessage(archive.error) : undefined}
        onConfirm={() => {
          if (!chosen) return;
          archive.mutate(chosen.id, {
            onSuccess: () => {
              setChosen(null);
              onClose();
            },
          });
        }}
        onClose={() => setChosen(null)}
      />
    </>
  );
}
