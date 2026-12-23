import { useState } from "react";

/** A HEAD request that fails has no body, so its message arrives empty. */
export function errorText(err: unknown): string {
  const message = (err as { message?: string } | null | undefined)?.message ?? (err == null ? "" : String(err));
  return message.trim() || "no details from the server";
}

/**
 * The query's error, held until a load succeeds. TanStack clears `error` and
 * goes back to "pending" when a query that has never loaded refetches, which
 * would flip a failed section to "Loading…" on every poll.
 */
export function useLoadError(query: { error: unknown; status: string }): unknown {
  const { error, status } = query;
  const [held, setHeld] = useState<unknown>(null);
  const next = error ?? (status === "success" ? null : held);
  if (next !== held) setHeld(next);
  return next;
}

export function LoadError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p className="error text-sm" role="alert">
      Couldn't load this: {errorText(error)}
    </p>
  );
}
