import { Btn, Note } from "../ui";
import { purchasesAllowed } from "../nativePlatform";
import type { BinderUsage } from "./model";

/** Why a free account can't have another private binder, and which one is using the room. */
export function PrivateLimitNote({
  usage,
  trialAvailable,
  makePublicHint,
}: {
  usage: BinderUsage;
  trialAvailable: boolean;
  /** "Make this one public" for a new binder, "Make that one public first" for an old one. */
  makePublicHint: string;
}) {
  const { privateCap: cap, privateBinders } = usage;
  const names = privateBinders.map((b) => b.name).join(", ");
  const count = `${cap} private ${cap === 1 ? "binder" : "binders"}`;
  const canBuy = purchasesAllowed();
  return (
    <Note
      role="status"
      title={canBuy ? `Your free plan includes ${count}.` : `You can have ${count}.`}
      actions={
        canBuy ? (
          <Btn size="sm" to="/settings#set-sec-plan">
            {trialAvailable ? "Try it free for 14 days" : "See the paid plan"}
          </Btn>
        ) : undefined
      }
    >
      {names && <>You’re using it for {names}. </>}
      {makePublicHint}
      {canBuy ? ", or upgrade to keep every binder private." : "."}
    </Note>
  );
}
