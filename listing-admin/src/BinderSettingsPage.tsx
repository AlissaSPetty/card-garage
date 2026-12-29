import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useActiveCollection, writeActiveCollectionId } from "./activeCollection";
import { useTrialAvailable } from "./alerts/useTrialAvailable";
import { ArchivedBinders } from "./binders/ArchivedBinders";
import { BlockedPeople } from "./binders/BlockedPeople";
import { CopyCardsSheet } from "./binders/CopyCardsSheet";
import { HandOverSheet } from "./binders/HandOverSheet";
import { InviteSheet } from "./binders/InviteSheet";
import { JoinRequests } from "./binders/JoinRequests";
import { binderUsage, countLine, dayWord, peopleLine, personName, possessive } from "./binders/model";
import { People } from "./binders/People";
import { PendingInvites } from "./binders/PendingInvites";
import { RenameSheet } from "./binders/RenameSheet";
import { useBinderSummaries, type BinderSummaries } from "./binders/useBinderSummaries";
import { VisibilitySection } from "./binders/VisibilitySection";
import {
  binderErrorMessage,
  useArchiveBinder,
  useBinderBlockedRequesters,
  useBinderMembers,
  useDeleteBinder,
  useLeave,
  useOutgoingTransfer,
  useUnarchiveBinder,
} from "./useBinder";
import { useCollectionCapabilities } from "./useCollectionCapabilities";
import { useIsOperator } from "./useIsOperator";
import { useMyCollections, type MyCollection } from "./useMyCollections";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useToast } from "./toast";
import {
  BackTrail,
  Btn,
  ConfirmSheet,
  ErrorState,
  Hero,
  ListRow,
  Note,
  Page,
  SectionHead,
  SkeletonList,
} from "./ui";
import "./binders.css";

/**
 * `/collection/binder`: settings for the active collection.
 *
 * What it offers is decided by `useCollectionCapabilities`, the same rules every
 * other write surface uses. The server is still the gate: the RPCs check again
 * and answer with the ZB0xx codes `binderErrorMessage()` translates.
 */
const TRAIL = <BackTrail crumbs={[{ label: "Collection", to: "/collection" }]} />;

export default function BinderSettingsPage({ session }: { session: Session }) {
  const userId = session.user.id;
  const list = useMyCollections(userId);
  const active = useActiveCollection(userId);
  const summaries = useBinderSummaries(userId, list.data);
  const binder = active.collection;

  if (!binder) {
    return (
      <Page hero={<Hero trail={TRAIL} title="Binder settings" />}>
        {list.isError ? (
          <ErrorState title="Your binders didn’t load" onRetry={() => void list.refetch()} />
        ) : list.data ? (
          <PersonalNote />
        ) : (
          <SkeletonList count={4} />
        )}
      </Page>
    );
  }
  const shared = { userId, binder, collections: list.data ?? [], summaries };
  // Keyed: another tab can switch binders, and an open "Delete" must not carry over.
  return binder.is_default ? (
    <PersonalSettings key={binder.id} {...shared} />
  ) : (
    <SharedSettings key={binder.id} {...shared} />
  );
}

type SettingsProps = {
  userId: string;
  binder: MyCollection;
  collections: MyCollection[];
  summaries: BinderSummaries;
};

function PersonalNote() {
  return (
    <Note title="Only you can see your collection.">
      To share cards with someone, make a new binder. Tap the binder name at the top of the page.
    </Note>
  );
}

function PersonalSettings({ userId, binder, collections, summaries }: SettingsProps) {
  const counts = summaries.counts[binder.id];
  return (
    <Page
      narrow
      hero={
        <Hero
          narrow
          trail={TRAIL}
          title="My Collection"
          sub={counts ? `${countLine(counts)}. Just you` : "Just you"}
        />
      }
    >
      <PersonalNote />
      <OldBinders {...{ userId, binder, collections, summaries }} />
    </Page>
  );
}

function OldBinders({ userId, binder, collections, summaries }: SettingsProps) {
  const archived = collections.filter(
    (c) => c.archived_at != null && c.id !== binder.id && c.role === "owner",
  );
  return (
    <ArchivedBinders
      userId={userId}
      binders={archived}
      summaries={summaries}
      heading={
        <SectionHead title="Archived binders" sub="Nothing can be added until you restore one" />
      }
    />
  );
}

type OpenSheet = "invite" | "rename" | "copy" | "handover" | "archive" | "delete" | "leave";

function SharedSettings({ userId, binder, collections, summaries }: SettingsProps) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { addToast } = useToast();
  const { tier, tierReady } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const caps = useCollectionCapabilities(binder, tier, isOperator);
  const trialAvailable = useTrialAvailable(userId);
  const usage = useMemo(() => binderUsage(collections, tier), [collections, tier]);

  const members = useBinderMembers(binder.id).data;
  const blocked = useBinderBlockedRequesters(binder.id, caps.canManage).data;
  const transfer = useOutgoingTransfer(binder.id, caps.canTransfer).data;
  const archive = useArchiveBinder(userId);
  const unarchive = useUnarchiveBinder(userId);
  const remove = useDeleteBinder(userId);
  const leave = useLeave(userId);

  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [newOwner, setNewOwner] = useState<string | null>(null);
  const [notEmailed, setNotEmailed] = useState<string | null>(null);
  const close = () => setSheet(null);

  if (params.get("view") === "blocked" && caps.canManage) {
    return <BlockedPeople userId={userId} binderId={binder.id} binderName={binder.name} />;
  }

  const live = !caps.isArchived;
  const others = (members ?? []).filter((m) => m.role !== "owner");
  const owner = members?.find((m) => m.role === "owner");
  const ownerName = owner ? personName(owner) : "the owner";
  const counts = summaries.counts[binder.id];
  const withWho = members ? peopleLine(members, userId) : "";

  const sub = caps.isOwner
    ? [counts && countLine(counts), withWho].filter(Boolean).join(". ")
    : `${owner ? `${possessive(personName(owner))} binder` : "Shared with you"}. ${
        live ? "You can add and remove cards" : "It’s archived, so you can only look"
      }`;

  // Your own collections only: the server refuses to copy from any other.
  const sources = collections.filter(
    (c) => c.id !== binder.id && c.role === "owner" && c.archived_at === null,
  );
  const canOffer = caps.canTransfer && live && transfer === null;

  const openHandOver = (to: string | null) => {
    setNewOwner(to);
    setSheet("handover");
  };
  const onSent = ({ email, emailed }: { email: string; emailed: boolean }) => {
    close();
    setNotEmailed(emailed ? null : email);
    if (emailed) addToast(`Invitation sent to ${email}`);
  };
  const goHome = () => {
    close();
    // Otherwise the rest of the app keeps pointing at a binder we no longer have.
    writeActiveCollectionId(null);
    navigate("/collection", { replace: true });
  };

  return (
    <Page
      hero={
        <Hero trail={TRAIL} title={binder.name} sub={sub}>
          {caps.canInvite && live && (
            <Btn
              variant="hero"
              disabled={!tierReady || members == null}
              onClick={() => setSheet("invite")}
            >
              Invite someone
            </Btn>
          )}
        </Hero>
      }
    >
      {caps.isArchived && (
        <Note
          title="This binder is archived."
          actions={
            caps.canManage ? (
              <Btn size="sm" busy={unarchive.isPending} onClick={() => unarchive.mutate(binder.id)}>
                {unarchive.isPending ? "Restoring…" : "Restore it"}
              </Btn>
            ) : undefined
          }
        >
          {caps.canManage
            ? "The cards are safe. Nothing can be added until you restore it."
            : "The cards are safe. Nothing can be added until the owner restores it."}
          {unarchive.error && (
            <p className="cx-error" role="alert">
              {binderErrorMessage(unarchive.error)}
            </p>
          )}
        </Note>
      )}
      {notEmailed && (
        <Note role="status" title="The invitation is saved, but the email didn’t go out.">
          Emails aren’t set up here yet, so {notEmailed} hasn’t heard from us.
        </Note>
      )}
      {transfer && (
        <WaitingForOwner
          name={personName(members?.find((m) => m.user_id === transfer.to_user) ?? {}, "them")}
          askedAt={transfer.created_at}
          expiresAt={transfer.expires_at}
        />
      )}

      <div className="bn-cols">
        <div>
          <VisibilitySection {...{ userId, binder, caps, usage, trialAvailable }} />
          {caps.canManage && <JoinRequests userId={userId} binderId={binder.id} />}
          <People
            userId={userId}
            binderId={binder.id}
            binderName={binder.name}
            caps={caps}
            offeredTo={transfer?.to_user ?? null}
            onHandOver={canOffer ? openHandOver : null}
          />
          {caps.canManage && (
            <PendingInvites
              userId={userId}
              binderId={binder.id}
              canResend={caps.canInvite && live}
              onSent={onSent}
            />
          )}
        </div>
        <div>
          <div className="bn-rows">
            {caps.canManage && live && <ListRow title="Rename" onClick={() => setSheet("rename")} />}
            {caps.canImport && live && (
              <ListRow title="Copy cards from another binder" onClick={() => setSheet("copy")} />
            )}
            {caps.canManage && (blocked?.length ?? 0) > 0 && (
              <ListRow
                title="Blocked people"
                sub={blocked!.length === 1 ? "1 person" : `${blocked!.length} people`}
                to="/collection/binder?view=blocked"
              />
            )}
            {canOffer && (
              <ListRow title="Hand it over to someone else" onClick={() => openHandOver(null)} />
            )}
            {caps.canManage && live && (
              <ListRow
                title="Archive"
                sub="Keeps the cards, but no one can add more"
                onClick={() => {
                  archive.reset();
                  setSheet("archive");
                }}
              />
            )}
            {caps.canManage && (
              <ListRow
                title="Delete binder"
                onClick={() => {
                  remove.reset();
                  setSheet("delete");
                }}
              />
            )}
          </div>
          {caps.isMember && !caps.isOwner && (
            <>
              <Btn
                variant="outline"
                onClick={() => {
                  leave.reset();
                  setSheet("leave");
                }}
              >
                Leave this binder
              </Btn>
              <p className="cx-hint">
                The cards stay with {ownerName}. You’d need a new invitation to come back.
              </p>
            </>
          )}
          <OldBinders {...{ userId, binder, collections, summaries }} />
        </div>
      </div>

      <InviteSheet
        open={sheet === "invite"}
        binderId={binder.id}
        tier={tier}
        others={others.length}
        trialAvailable={trialAvailable}
        onSent={onSent}
        onClose={close}
      />
      <RenameSheet open={sheet === "rename"} userId={userId} binder={binder} onClose={close} />
      <CopyCardsSheet
        open={sheet === "copy"}
        {...{ userId, binder, sources, summaries }}
        onCopied={(from) => {
          close();
          addToast(`Copied everything from ${from}`);
        }}
        onClose={close}
      />
      <HandOverSheet
        open={sheet === "handover"}
        userId={userId}
        binderId={binder.id}
        binderName={binder.name}
        candidates={others}
        initial={newOwner}
        onClose={close}
      />
      <ConfirmSheet
        open={sheet === "archive"}
        title={`Archive ${binder.name}?`}
        body="Nothing gets deleted. No one can add or remove cards until you restore it."
        confirmLabel="Archive it"
        busyLabel="Archiving…"
        busy={archive.isPending}
        error={archive.error ? binderErrorMessage(archive.error) : undefined}
        onConfirm={() => archive.mutate(binder.id, { onSuccess: close })}
        onClose={close}
      />
      <ConfirmSheet
        open={sheet === "delete"}
        title={`Delete ${binder.name}?`}
        body={deleteBody(counts && counts.cards + counts.boxes > 0 ? countLine(counts) : null, others.map((m) => personName(m)))}
        confirmLabel="Delete forever"
        busyLabel="Deleting…"
        cancelLabel="Keep it"
        danger
        typedWord="DELETE"
        busy={remove.isPending}
        error={remove.error ? binderErrorMessage(remove.error) : undefined}
        onConfirm={() => remove.mutate(binder.id, { onSuccess: goHome })}
        onClose={close}
      />
      <ConfirmSheet
        open={sheet === "leave"}
        title={`Leave ${binder.name}?`}
        body={`The cards stay with ${ownerName}. You’d need a new invitation to come back.`}
        confirmLabel="Leave it"
        busyLabel="Leaving…"
        cancelLabel="Stay"
        danger
        busy={leave.isPending}
        error={leave.error ? binderErrorMessage(leave.error) : undefined}
        onConfirm={() => leave.mutate(binder.id, { onSuccess: goHome })}
        onClose={close}
      />
    </Page>
  );
}

function deleteBody(what: string | null, others: string[]): string {
  const contents = what ? `the binder and its ${what}` : "the binder";
  const who =
    others.length === 0
      ? ""
      : others.length === 1
        ? ` for you and ${others[0]}`
        : " for everyone in it";
  return `This removes ${contents}${who}. You can’t undo it.`;
}

/** The owner's side of a handover. There is no way to take the offer back, so none is shown. */
function WaitingForOwner({
  name,
  askedAt,
  expiresAt,
}: {
  name: string;
  askedAt: string;
  expiresAt: string;
}) {
  if (Date.parse(expiresAt) <= Date.now()) {
    return (
      <Note title={`Your offer to ${name} ran out`}>
        You’re still the owner. You can offer it to someone again tomorrow.
      </Note>
    );
  }
  return (
    <div className="cx-note">
      <h2 className="cx-h2">Waiting for {name}</h2>
      <p className="bn-tight">
        You asked {name} to take over this binder {dayWord(askedAt)}. You’re still the owner until they
        accept. The offer lasts 7 days.
      </p>
    </div>
  );
}
