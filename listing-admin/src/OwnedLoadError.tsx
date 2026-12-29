import { Btn, Note } from "./ui";

/** Shown when the collection didn’t load, so nothing can say what is owned or missing. */
export function OwnedLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <Note
      role="alert"
      title="We can’t show what you’ve collected"
      actions={<Btn size="sm" onClick={onRetry}>Try again</Btn>}
    >
      Your cards are safe. We’re just having trouble reading them right now.
    </Note>
  );
}
