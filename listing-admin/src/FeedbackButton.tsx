import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useDismiss } from "./ui/useDismiss";
import { IconClose, IconFeedback } from "./ui/icons";
import { Button } from "./ui";

/**
 * "Send feedback" — a small floating action button mounted globally (see
 * FeedbackGate in App.tsx) mirroring the Mimir desktop app's feedback widget.
 * Works logged-out and signed-in: `supabase.functions.invoke` auto-attaches
 * the caller's JWT when a session exists and falls back to the anon key when
 * it doesn't, so this component never branches on `session` for the request
 * itself — only for which diagnostics fields it's allowed to add.
 *
 * POSTs to the `report-issue` Edge Function (owned by a separate change),
 * which files a GitHub issue. The server derives the opaque reporter id from
 * the JWT itself — this component must NEVER put an email, name, or user id
 * in the body (see the diagnostics list below, which is the honest account of
 * everything that leaves the browser).
 */

type FeedbackType = "bug" | "feature" | "improvement" | "other" | "data_error";

const FEEDBACK_TYPES: { key: FeedbackType; label: string; description?: string }[] = [
  { key: "bug", label: "Bug" },
  { key: "feature", label: "Feature" },
  { key: "improvement", label: "Improvement" },
  { key: "other", label: "Other" },
  { key: "data_error", label: "Wrong price", description: "Price seems incorrect" },
];

const MAX_DETAILS_LENGTH = 5000;
/** How long the "Thanks — sent!" confirmation stays up before the modal closes itself. */
const SUCCESS_AUTOCLOSE_MS = 1400;

function TypeIcon({ type }: { type: FeedbackType }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none" as const,
    stroke: "currentColor" as const,
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    focusable: false,
  };
  switch (type) {
    case "bug":
      return (
        <svg {...common}>
          <circle cx="12" cy="13" r="6" />
          <line x1="12" y1="7" x2="12" y2="4" />
          <line x1="9" y1="5.5" x2="8" y2="3.5" />
          <line x1="15" y1="5.5" x2="16" y2="3.5" />
          <line x1="6" y1="12" x2="3" y2="11" />
          <line x1="6" y1="16" x2="3" y2="17" />
          <line x1="18" y1="12" x2="21" y2="11" />
          <line x1="18" y1="16" x2="21" y2="17" />
        </svg>
      );
    case "feature":
      return (
        <svg {...common}>
          <path d="M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6L12 3z" />
        </svg>
      );
    case "improvement":
      return (
        <svg {...common}>
          <polyline points="3 17 9 11 13 15 21 7" />
          <polyline points="14 7 21 7 21 14" />
        </svg>
      );
    case "other":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <line x1="12" y1="16" x2="12" y2="11.5" />
          <line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
      );
    case "data_error":
      return (
        <svg {...common}>
          <line x1="12" y1="1" x2="12" y2="23" />
          <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
        </svg>
      );
  }
}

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

export default function FeedbackButton({ session }: { session: Session | null }) {
  const [isOpen, setIsOpen] = useState(false);
  const [type, setType] = useState<FeedbackType>("bug");
  const [details, setDetails] = useState("");
  const [justSent, setJustSent] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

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

  function openModal() {
    mutation.reset();
    setJustSent(false);
    setIsOpen(true);
  }

  // Escape + outside-click, shared with every other floating layer in the app.
  useDismiss({
    active: isOpen,
    ref: modalRef,
    onDismiss: resetAndClose,
    closeOnScroll: false,
    ignore: fabRef,
  });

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
    <div className="cg-fb-root cg-cd">
      <button
        ref={fabRef}
        type="button"
        className="cg-fb-fab"
        onClick={isOpen ? resetAndClose : openModal}
        aria-label="Send feedback"
        title="Send feedback"
      >
        <IconFeedback size={20} />
        <span className="cg-fb-fab-label">Feedback</span>
      </button>

      {isOpen && (
        <div
          className="cg-set-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Send feedback"
          onClick={resetAndClose}
        >
          <div
            ref={modalRef}
            className="cg-set-modal cg-fb-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cg-set-modal-head">
              <div className="cg-set-modal-head-row">
                <div className="cg-set-modal-title">Send feedback</div>
                <button
                  type="button"
                  className="cg-set-modal-esc"
                  onClick={resetAndClose}
                  aria-label="Close"
                  title="Close"
                >
                  <IconClose size={16} aria-hidden />
                </button>
              </div>
            </div>

            <form className="cg-set-modal-body cg-fb-body" onSubmit={handleSubmit}>
              {justSent ? (
                <p className="cg-fb-success" role="status">
                  Thanks — sent!
                </p>
              ) : (
                <>
                  <div className="cg-fb-section">
                    <div className="cg-fb-section-label" id="cg-fb-type-label">
                      What kind of feedback?
                    </div>
                    <div
                      className="cg-fb-typegrid"
                      role="group"
                      aria-labelledby="cg-fb-type-label"
                    >
                      {FEEDBACK_TYPES.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          className={`cg-fb-type-btn${type === opt.key ? " is-selected" : ""}`}
                          aria-pressed={type === opt.key}
                          onClick={() => setType(opt.key)}
                        >
                          <TypeIcon type={opt.key} />
                          <span>{opt.label}</span>
                          {opt.description && (
                            <span className="cg-fb-type-desc">{opt.description}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="cg-fb-section">
                    <label className="cg-fb-section-label" htmlFor="cg-fb-details">
                      Details (optional)
                    </label>
                    <textarea
                      id="cg-fb-details"
                      className="cg-fb-textarea"
                      value={details}
                      onChange={(e) => setDetails(e.target.value.slice(0, MAX_DETAILS_LENGTH))}
                      onKeyDown={onDetailsKeyDown}
                      maxLength={MAX_DETAILS_LENGTH}
                      placeholder="What happened, what you expected, steps to reproduce…"
                      rows={4}
                    />
                  </div>

                  <details className="cg-fb-diagnostics">
                    <summary>
                      <span>Attached diagnostics</span>
                      <span className="cg-fb-diagnostics-note">no keys or secrets</span>
                    </summary>
                    <ul className="cg-fb-diagnostics-list">
                      <li>Current page (path + query string)</li>
                      <li>Browser &amp; OS (user agent string)</li>
                      <li>Screen size, language &amp; timezone</li>
                      <li>App version{session?.user?.id ? " & plan tier" : ""}</li>
                    </ul>
                  </details>

                  {mutation.isError && (
                    <p className="cg-set-error" role="alert">
                      {mutation.error?.message || "Couldn't send feedback — try again."}
                    </p>
                  )}

                  <div className="cg-fb-footer">
                    <span className="cg-fb-hint">⌘/Ctrl+⏎ to send</span>
                    <div className="cg-fb-footer-actions">
                      <Button family="set" variant="ghost" type="button" onClick={resetAndClose}>
                        Cancel
                      </Button>
                      <Button family="set" variant="primary" type="submit" disabled={mutation.isPending}>
                        {mutation.isPending ? "Sending…" : "Send"}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
