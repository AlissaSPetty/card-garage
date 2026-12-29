/** Opens the "Send feedback" sheet (FeedbackDialog, mounted once in App.tsx) from anywhere. */
export const OPEN_FEEDBACK_EVENT = "cg:open-feedback";

export function openFeedback(): void {
  window.dispatchEvent(new Event(OPEN_FEEDBACK_EVENT));
}
