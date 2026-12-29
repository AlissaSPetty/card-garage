import { useState } from "react";
import { Btn, Note, Sheet } from "../ui";
import { binderErrorMessage, useInitiateTransfer, type BinderMember } from "../useBinder";
import { personName } from "./model";
import { RadioRow } from "./parts";

type Props = {
  userId: string;
  binderId: string;
  binderName: string;
  /** Everyone in the binder except the owner. */
  candidates: readonly BinderMember[];
  initial: string | null;
  onClose: () => void;
};

/** Offers the binder to someone in it. Nothing changes until they accept. */
export function HandOverSheet({ open, ...p }: Props & { open: boolean }) {
  const none = p.candidates.length === 0;
  return (
    <Sheet
      open={open}
      onClose={p.onClose}
      title={`Hand over ${p.binderName}`}
      sub={
        none
          ? "Only someone who’s already in the binder can take it over. Invite them first."
          : "Pick the new owner. They have to say yes first."
      }
    >
      {none ? (
        <Btn block onClick={p.onClose}>
          Got it
        </Btn>
      ) : (
        <HandOverForm {...p} />
      )}
    </Sheet>
  );
}

function HandOverForm({ userId, binderId, candidates, initial, onClose }: Props) {
  const offer = useInitiateTransfer(userId);
  const [picked, setPicked] = useState(initial ?? (candidates.length === 1 ? candidates[0].user_id : null));
  const person = candidates.find((m) => m.user_id === picked);
  const name = person && personName(person);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!person || offer.isPending) return;
        offer.mutate({ collectionId: binderId, toUserId: person.user_id }, { onSuccess: onClose });
      }}
    >
      <fieldset className="bn-choices">
        <legend className="cx-sr">New owner</legend>
        {candidates.map((m) => (
          <RadioRow
            key={m.user_id}
            group="bn-new-owner"
            checked={m.user_id === picked}
            title={personName(m)}
            sub="Can add and remove cards"
            onChange={() => setPicked(m.user_id)}
          />
        ))}
      </fieldset>
      {name && (
        <Note>
          {name} will be able to rename, share or delete it. You’ll still be able to add cards.
        </Note>
      )}
      {offer.error && (
        <p className="cx-error" role="alert">
          {binderErrorMessage(offer.error)}
        </p>
      )}
      <Btn type="submit" block disabled={!person} busy={offer.isPending}>
        {offer.isPending ? "Asking…" : name ? `Ask ${name}` : "Ask them"}
      </Btn>
      <Btn variant="quiet" block disabled={offer.isPending} onClick={onClose}>
        Cancel
      </Btn>
    </form>
  );
}
