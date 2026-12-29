import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { OPEN_FEEDBACK_EVENT } from "./feedback";
import { supabase } from "./supabaseClient";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { Btn, Chip, ChipRow, Field, Sheet } from "./ui";

/**
 * The "Send feedback" sheet. Mounted once (FeedbackGate in App.tsx) with no
 * button of its own: anything can open it with `openFeedback()` (feedback.ts).
 * Works logged-out and signed-in: `supabase.functions.invoke` auto-attaches
 * the caller's JWT when a session exists and falls back to the anon key when
 * it doesn't, so this component never branches on `session` for the request
 * itself — only for which diagnostics fields it's allowed to add.
 *
 * POSTs to the `report-issue` Edge Function (owned by a separate change),
 * which files a GitHub issue. The server derives the opaque reporter id from
 * the JWT itself — this component must NEVER put an email, name, or user id
 * in the body (see the "What we send" list below, which is the honest account
 * of everything that leaves the browser).
 */

type FeedbackType = "bug" | "feature" | "improvement" | "other" | "data_error";

const FEEDBACK_TYPES: { key: FeedbackType; label: string }[] = [
  { key: "bug", label: "Something’s broken" },
  { key: "data_error", label: "Wrong price" },
  { key: "feature", label: "New idea" },
  { key: "improvement", label: "Make it better" },
  { key: "other", label: "Other" },
];

const MAX_DETAILS_LENGTH = 5000;
/** How long the "Thanks, sent!" confirmation stays up before the sheet closes itself. */
const SUCCESS_AUTOCLOSE_MS = 1400;

type FeedbackDiagnostics = {
  userAgent: string;
  viewport: { w: number; h: number };
  language: string;
  timezone: string;
  timestamp: string;
  appCommit: string;
  tier?: string;
  signedIn: boolean;
};

type FeedbackPayload = {
  type: FeedbackType;
  details: string;
  page: string;
  diagnostics: FeedbackDiagnostics;
};

type ReportIssueResult = {
  ok?: boolean;
  mode?: string;
  error?: string;
} | null;

/**
 * Thin mutation wrapper matching the useMarkSold.ts idiom: throws on either a
 * transport error or a `{error}` payload so the caller only has one failure
 * path to handle. `mode: "stub"` (the report-issue fn's dev/no-token fallback)
 * is treated as success from the user's point of view — the UI has no way to
 * distinguish "issue filed" from "logged, GitHub not wired up yet", and both
 * mean "we got your feedback".
 */
function useReportIssue() {
  return useMutation<ReportIssueResult, Error, FeedbackPayload>({
    mutationFn: async (payload) => {
      const { data, error } = await supabase.functions.invoke<ReportIssueResult>(
        "report-issue",
        { body: payload },
      );
      if (error) throw new Error(error.message);
      const result = data as ReportIssueResult;
      if (result?.error) throw new Error(result.error);
      return result;
    },
  });
}

export default function FeedbackDialog({ session }: { session: Session | null }) {
  const [isOpen, setIsOpen] = useState(false);
  const [type, setType] = useState<FeedbackType>("bug");
  const [details, setDetails] = useState("");
  const [justSent, setJustSent] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  // Server enforcement of paid-only surfaces lives elsewhere — this is purely
  // descriptive diagnostics for whoever triages the issue, so a stale/absent
  // tier is harmless. Query is a no-op while logged out (userId undefined).
  const { tier } = useSubscriptionTier(session?.user?.id);

  const mutation = useReportIssue();

  function clearCloseTimer() {
    if (closeTimerRef.current != null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  useEffect(() => clearCloseTimer, []);

  function resetAndClose() {
    clearCloseTimer();
    setIsOpen(false);
    setType("bug");
    setDetails("");
    setJustSent(false);
    mutation.reset();
  }

  const openRef = useRef(() => {});
  openRef.current = () => {
    clearCloseTimer();
    mutation.reset();
    setJustSent(false);
    setIsOpen(true);
  };
  useEffect(() => {
    const onOpen = () => openRef.current();
    window.addEventListener(OPEN_FEEDBACK_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_FEEDBACK_EVENT, onOpen);
  }, []);

  async function handleSubmit(e?: FormEvent) {
    e?.preventDefault();
    if (mutation.isPending || justSent) return;
    const diagnostics: FeedbackDiagnostics = {
      userAgent: navigator.userAgent,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      language: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      timestamp: new Date().toISOString(),
      appCommit: typeof __APP_COMMIT__ !== "undefined" ? __APP_COMMIT__ : "dev",
      signedIn: !!session?.user?.id,
      ...(session?.user?.id ? { tier } : {}),
    };
    const payload: FeedbackPayload = {
      type,
      details: details.trim(),
      page: window.location.pathname + window.location.search,
      diagnostics,
    };
    try {
      await mutation.mutateAsync(payload);
      setJustSent(true);
      closeTimerRef.current = window.setTimeout(resetAndClose, SUCCESS_AUTOCLOSE_MS);
    } catch {
      // surfaced below via mutation.error
    }
  }

  // Cmd/Ctrl+Enter sends from the details textarea — plain Enter stays a
  // newline, matching every other multi-line field in the app.
  function onDetailsKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSubmit();
    }
  }

  return (
    <Sheet open={isOpen} onClose={resetAndClose} title="Send feedback">
      {justSent ? (
        <p className="cx-sub" role="status">
          Thanks, sent!
        </p>
      ) : (
        <form onSubmit={handleSubmit}>
          <h3>What’s it about?</h3>
          <ChipRow label="What’s it about?">
            {FEEDBACK_TYPES.map((opt) => (
              <Chip key={opt.key} pressed={type === opt.key} onClick={() => setType(opt.key)}>
                {opt.label}
              </Chip>
            ))}
          </ChipRow>
          <Field
            multiline
            label="Tell us more"
            optional
            value={details}
            onChange={(e) => setDetails(e.target.value.slice(0, MAX_DETAILS_LENGTH))}
            onKeyDown={onDetailsKeyDown}
            maxLength={MAX_DETAILS_LENGTH}
            placeholder={
              type === "data_error"
                ? "Which card, and what price did you expect?"
                : "What happened, and what did you expect?"
            }
            hint="We include the page you were on and your device type. Never your password."
          />
          <details className="cx-details">
            <summary>What we send</summary>
            <ul>
              <li>The page you were on, with its address</li>
              <li>Your browser and device type</li>
              <li>Screen size, language and time zone</li>
              <li>App version{session?.user?.id ? " and plan" : ""}</li>
            </ul>
          </details>
          {mutation.isError && (
            <p className="cx-error" role="alert">
              {mutation.error?.message || "Couldn’t send it. Try again."}
            </p>
          )}
          <Btn type="submit" block busy={mutation.isPending}>
            {mutation.isPending ? "Sending…" : "Send"}
          </Btn>
        </form>
      )}
    </Sheet>
  );
}
