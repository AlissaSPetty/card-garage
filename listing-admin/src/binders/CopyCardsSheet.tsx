import { useState } from "react";
import { Btn, Note, Sheet } from "../ui";
import { binderErrorMessage, useImportCollection } from "../useBinder";
import type { MyCollection } from "../useMyCollections";
import { countLine } from "./model";
import { RadioRow } from "./parts";
import type { BinderSummaries } from "./useBinderSummaries";

type Props = {
  userId: string;
  binder: MyCollection;
  /** Collections this person owns: the server refuses to copy from any other. */
  sources: readonly MyCollection[];
  summaries: BinderSummaries;
  onCopied: (fromName: string) => void;
  onClose: () => void;
};

export function CopyCardsSheet({ open, ...p }: Props & { open: boolean }) {
  return (
    <Sheet
      open={open}
      onClose={p.onClose}
      title="Copy cards from another binder"
      sub={
        p.sources.length === 0
          ? "You don’t have another binder to copy from."
          : `Everything in it is added to ${p.binder.name}. Nothing is taken out of the old one.`
      }
    >
      {p.sources.length === 0 ? (
        <Btn block onClick={p.onClose}>
          Got it
        </Btn>
      ) : (
        <CopyForm {...p} />
      )}
    </Sheet>
  );
}

function CopyForm({ userId, binder, sources, summaries, onCopied, onClose }: Props) {
  const copy = useImportCollection(userId);
  const [picked, setPicked] = useState<string | null>(null);
  const source = sources.find((c) => c.id === picked);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!source || copy.isPending) return;
        copy.mutate(
          { sourceId: source.id, targetId: binder.id },
          { onSuccess: () => onCopied(source.name) },
        );
      }}
    >
      <fieldset className="bn-choices">
        <legend className="cx-sr">Copy from</legend>
        {sources.map((c) => (
          <RadioRow
            key={c.id}
            group="bn-copy-source"
            checked={c.id === picked}
            title={c.is_default ? "My Collection" : c.name}
            sub={summaries.counts[c.id] && countLine(summaries.counts[c.id])}
            onChange={() => setPicked(c.id)}
          />
        ))}
      </fieldset>
      {/* The copy adds up and does not check for repeats: say so first. */}
      <Note>
        Graded cards come too, with what you paid and when you got them. Copying the same binder twice
        adds everything twice.
      </Note>
      {/* Lot rows of a public binder are readable without signing in (20261036000000). */}
      {binder.visibility === "public" && (
        <Note title="This binder is public">
          What you paid is copied into it and isn’t kept private there. Make the binder private first
          if you’d rather nobody could find it.
        </Note>
      )}
      {copy.error && (
        <p className="cx-error" role="alert">
          {binderErrorMessage(copy.error)}
        </p>
      )}
      <Btn type="submit" block disabled={!source} busy={copy.isPending}>
        {copy.isPending ? "Copying…" : "Copy the cards"}
      </Btn>
      <Btn variant="quiet" block disabled={copy.isPending} onClick={onClose}>
        Cancel
      </Btn>
    </form>
  );
}
