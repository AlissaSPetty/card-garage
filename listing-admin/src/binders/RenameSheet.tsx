import { useState } from "react";
import { Btn, Field, Sheet } from "../ui";
import { binderErrorMessage, useRenameBinder } from "../useBinder";
import type { MyCollection } from "../useMyCollections";

type Props = { userId: string; binder: MyCollection; onClose: () => void };

export function RenameSheet({ open, ...p }: Props & { open: boolean }) {
  return (
    <Sheet open={open} onClose={p.onClose} title="Rename">
      <RenameForm {...p} />
    </Sheet>
  );
}

function RenameForm({ userId, binder, onClose }: Props) {
  const rename = useRenameBinder(userId);
  const [name, setName] = useState(binder.name);
  const next = name.trim();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!next || rename.isPending) return;
        if (next === binder.name) onClose();
        else rename.mutate({ collectionId: binder.id, name: next }, { onSuccess: onClose });
      }}
    >
      <Field
        label="Binder name"
        value={name}
        data-autofocus=""
        maxLength={80}
        autoComplete="off"
        error={rename.error ? binderErrorMessage(rename.error) : undefined}
        onChange={(e) => setName(e.target.value)}
      />
      <Btn type="submit" block disabled={!next} busy={rename.isPending}>
        {rename.isPending ? "Saving…" : "Save"}
      </Btn>
      <Btn variant="quiet" block disabled={rename.isPending} onClick={onClose}>
        Cancel
      </Btn>
    </form>
  );
}
