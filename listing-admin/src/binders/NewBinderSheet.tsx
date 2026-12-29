import { useState, type FormEvent } from "react";
import { Btn, Field, Segmented, Sheet } from "../ui";
import { binderErrorMessage, useCreateBinder } from "../useBinder";
import type { BinderUsage } from "./model";
import { PrivateLimitNote } from "./PrivateLimitNote";

type Visibility = "public" | "private";

export const VISIBILITY_OPTIONS = [
  { value: "private", label: "Private" },
  { value: "public", label: "Public" },
] as const;

type Props = {
  userId: string;
  usage: BinderUsage;
  trialAvailable: boolean;
  onCreated: (id: string) => void;
  onClose: () => void;
};

export function NewBinderSheet({ open, ...rest }: Props & { open: boolean }) {
  return (
    <Sheet
      open={open}
      onClose={rest.onClose}
      title="New binder"
      right={`${rest.usage.used} of ${rest.usage.cap} used`}
    >
      <NewBinderForm {...rest} />
    </Sheet>
  );
}

function NewBinderForm({ userId, usage, trialAvailable, onCreated, onClose }: Props) {
  const create = useCreateBinder(userId);
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("private");
  const blocked = visibility === "private" && usage.privateFull;
  const ready = name.trim() !== "" && !create.isPending;

  function make(as: Visibility) {
    if (!ready) return;
    create.mutate({ name: name.trim(), visibility: as }, { onSuccess: onCreated });
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    // Enter must never turn a binder the user asked to be private into a public one.
    if (!blocked) make(visibility);
  }

  return (
    <form onSubmit={submit}>
      <Field
        label="Binder name"
        value={name}
        data-autofocus=""
        maxLength={80}
        autoComplete="off"
        placeholder="Like “Eevee & friends”"
        onChange={(e) => setName(e.target.value)}
      />
      <Segmented
        label="Who can see it"
        options={VISIBILITY_OPTIONS}
        value={visibility}
        onChange={setVisibility}
      />
      {blocked ? (
        <PrivateLimitNote
          usage={usage}
          trialAvailable={trialAvailable}
          makePublicHint="Make this one public"
        />
      ) : (
        <p className="cx-hint">
          {visibility === "private"
            ? "Only you and people you invite can see it."
            : "Anyone with the link can look. Only people you approve can add cards."}
        </p>
      )}
      {create.isError && (
        <p className="cx-error" role="alert">
          {binderErrorMessage(create.error)}
        </p>
      )}
      {blocked ? (
        <Btn
          variant="outline"
          block
          disabled={!ready}
          busy={create.isPending}
          onClick={() => make("public")}
        >
          {create.isPending ? "Making it…" : "Make it public instead"}
        </Btn>
      ) : (
        <Btn type="submit" block disabled={!ready} busy={create.isPending}>
          {create.isPending ? "Making it…" : "Make binder"}
        </Btn>
      )}
      <Btn variant="quiet" block disabled={create.isPending} onClick={onClose}>
        Cancel
      </Btn>
    </form>
  );
}
