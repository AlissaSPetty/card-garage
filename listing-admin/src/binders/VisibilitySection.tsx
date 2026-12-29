import { useState } from "react";
import { Btn, IconLink, Note, SectionHead, Segmented } from "../ui";
import { publicAppOrigin } from "../nativePlatform";
import { binderErrorCode, binderErrorMessage, useSetBinderVisibility } from "../useBinder";
import type { CollectionCapabilities } from "../useCollectionCapabilities";
import type { MyCollection } from "../useMyCollections";
import type { BinderUsage } from "./model";
import { VISIBILITY_OPTIONS } from "./NewBinderSheet";
import { PrivateLimitNote } from "./PrivateLimitNote";

/** Everyone in the binder sees who can look at it; only the owner can change it. */
export function VisibilitySection({
  userId,
  binder,
  caps,
  usage,
  trialAvailable,
}: {
  userId: string;
  binder: MyCollection;
  caps: CollectionCapabilities;
  usage: BinderUsage;
  trialAvailable: boolean;
}) {
  const setVisibility = useSetBinderVisibility(userId);
  const canChange = caps.canManage && !caps.isArchived;
  const hitLimit = binderErrorCode(setVisibility.error) === "ZB066";
  return (
    <section aria-labelledby="bn-visibility">
      <SectionHead id="bn-visibility" title="Who can see it" />
      {canChange && (
        <Segmented
          label="Who can see it"
          className="bn-seg"
          options={VISIBILITY_OPTIONS.map((o) => ({ ...o, disabled: setVisibility.isPending }))}
          value={setVisibility.isPending ? setVisibility.variables.visibility : binder.visibility}
          onChange={(visibility) => {
            if (visibility !== binder.visibility) {
              setVisibility.mutate({ collectionId: binder.id, visibility });
            }
          }}
        />
      )}
      {!canChange ? null : hitLimit ? (
        <PrivateLimitNote
          usage={usage}
          trialAvailable={trialAvailable}
          makePublicHint="Make that one public first"
        />
      ) : (
        setVisibility.isError && (
          <p className="cx-error" role="alert">
            {binderErrorMessage(setVisibility.error)}
          </p>
        )
      )}
      <WhoCanSeeNote binder={binder} caps={caps} />
    </section>
  );
}

function WhoCanSeeNote({ binder, caps }: { binder: MyCollection; caps: CollectionCapabilities }) {
  if (!caps.isPublic) {
    return (
      <Note>
        <strong>Only people in this binder can see it.</strong>
        {caps.canInvite && !caps.isArchived && " Nobody else can, until you invite them."}
      </Note>
    );
  }
  // The public page refuses an archived binder, so its link would go nowhere.
  if (caps.isArchived) {
    return (
      <Note>
        <strong>The link is off while this binder is archived.</strong> It works again once the binder is
        restored.
      </Note>
    );
  }
  return (
    <Note actions={binder.share_token ? <ShareLink token={binder.share_token} /> : undefined}>
      <strong>Anyone with the link can look.</strong>{" "}
      {caps.isOwner
        ? "Only people you approve can add cards."
        : "Only people the owner approves can add cards."}
    </Note>
  );
}

function ShareLink({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const url = `${publicAppOrigin()}/b/${token}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("failed");
    }
  }
  return (
    <>
      <Btn size="sm" icon={<IconLink size={20} />} onClick={() => void copy()}>
        <span aria-live="polite">{state === "copied" ? "Copied" : "Copy link"}</span>
      </Btn>
      <Btn size="sm" variant="quiet" className="bn-see" to={`/b/${token}`}>
        See what visitors see
      </Btn>
      {state === "failed" && (
        <p className="bn-url" role="status">
          Copy it from here: {url}
        </p>
      )}
    </>
  );
}
