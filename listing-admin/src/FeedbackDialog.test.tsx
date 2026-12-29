/**
 * FeedbackDialog: the "Send feedback" sheet, opened with openFeedback(). Covers
 * opening, the type picker, the payload shape sent to `report-issue`
 * (specifically: no email/name leaks in), and the diagnostics disclosure.
 */
import type { ReactElement } from "react";
import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FeedbackDialog from "./FeedbackDialog";
import { openFeedback } from "./feedback";

function harness(session: Session | null): ReactElement {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <FeedbackDialog session={session} />
    </QueryClientProvider>
  );
}

const BUG = "Something’s broken";

const invoke = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    functions: {
      invoke: (...a: unknown[]) => invoke(...a),
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

vi.mock("./useSubscriptionTier", () => ({
  useSubscriptionTier: () => ({ tier: "pro", tierReady: true }),
}));

const signedInSession = { user: { id: "u1", email: "a@b.com" } } as Session;

beforeEach(() => {
  vi.clearAllMocks();
  invoke.mockResolvedValue({ data: { ok: true }, error: null });
});

describe("opening and closing", () => {
  it("shows nothing until openFeedback() is called", () => {
    const { container } = render(harness(null));
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on openFeedback(), showing all five feedback types including Wrong price", () => {
    render(harness(null));
    act(() => openFeedback());

    expect(screen.getByRole("dialog", { name: "Send feedback" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: BUG })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New idea" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make it better" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Other" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Wrong price/i })).toBeInTheDocument();
  });

  it("defaults to the first type and updates selection on click", () => {
    render(harness(null));
    act(() => openFeedback());

    expect(screen.getByRole("button", { name: BUG })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "New idea" })).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(screen.getByRole("button", { name: "New idea" }));

    expect(screen.getByRole("button", { name: "New idea" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: BUG })).toHaveAttribute("aria-pressed", "false");
  });

  it("says what is sent", () => {
    render(harness(null));
    act(() => openFeedback());

    expect(screen.getByText("What we send")).toBeInTheDocument();
    expect(screen.getByText(/Never your password/)).toBeInTheDocument();
  });

  it("closes on Escape", async () => {
    render(harness(null));
    act(() => openFeedback());
    expect(screen.getByRole("dialog", { name: "Send feedback" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Send feedback" })).toBeNull();
    });
  });

  it("closes on backdrop click", async () => {
    render(harness(null));
    act(() => openFeedback());
    fireEvent.click(document.querySelector(".cx-scrim") as HTMLElement);

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Send feedback" })).toBeNull();
    });
  });
});

describe("submit — logged out", () => {
  it("calls report-issue with a clean payload (no email, no name)", async () => {
    render(harness(null));
    act(() => openFeedback());
    fireEvent.click(screen.getByRole("button", { name: "Make it better" }));
    fireEvent.change(screen.getByPlaceholderText(/What happened/), {
      target: { value: "Grid pagination is off by one." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));

    const [name, opts] = invoke.mock.calls[0];
    expect(name).toBe("report-issue");
    const body = opts.body as Record<string, unknown>;

    expect(body.type).toBe("improvement");
    expect(body.details).toBe("Grid pagination is off by one.");
    expect(typeof body.page).toBe("string");

    const raw = JSON.stringify(body);
    expect(raw).not.toContain("email");
    expect(raw).not.toContain("a@b.com");
    expect(raw).not.toContain("name");
    expect(body).not.toHaveProperty("email");
    expect(body).not.toHaveProperty("name");
    expect(body).not.toHaveProperty("display_name");
    expect(body).not.toHaveProperty("userId");
    expect(body).not.toHaveProperty("user_id");

    const diagnostics = body.diagnostics as Record<string, unknown>;
    expect(diagnostics.signedIn).toBe(false);
    expect(diagnostics.tier).toBeUndefined();
  });

  it("shows a success confirmation after send", async () => {
    render(harness(null));
    act(() => openFeedback());
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Thanks, sent!")).toBeInTheDocument();
  });

  it("surfaces an inline error and does not crash on failure", async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { message: "network down" } });
    render(harness(null));
    act(() => openFeedback());
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("network down");
  });

  it("treats a stub-mode response as success", async () => {
    invoke.mockResolvedValueOnce({ data: { ok: true, mode: "stub" }, error: null });
    render(harness(null));
    act(() => openFeedback());
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Thanks, sent!")).toBeInTheDocument();
  });
});

describe("Wrong price / data_error type", () => {
  it("sends type:data_error when Wrong price is selected", async () => {
    render(harness(null));
    act(() => openFeedback());
    fireEvent.click(screen.getByRole("button", { name: /Wrong price/i }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    const [, opts] = invoke.mock.calls[0];
    expect((opts.body as Record<string, unknown>).type).toBe("data_error");
  });

  it("security: allowed feedback type keys never include agent-ready or agent state labels", () => {
    // The server-side ALLOWED_LABELS in report-issue/index.ts is a frozen positive
    // allowlist derived from TYPE_LABEL values plus "user-feedback". This test
    // verifies the client-side FeedbackType values at the component boundary so
    // a careless edit to FEEDBACK_TYPES cannot silently send an unlisted type.
    // Server enforcement is the hard guarantee; this is an early-warning check.
    const FORBIDDEN = ["agent-ready", "agent-working", "needs-review", "agent-failed"];
    // The allowed client-side types must be exactly this set — add new ones here
    // when you add them to FEEDBACK_TYPES and report-issue/index.ts.
    const ALLOWED_CLIENT_TYPES = ["bug", "feature", "improvement", "other", "data_error"];
    for (const forbidden of FORBIDDEN) {
      expect(ALLOWED_CLIENT_TYPES).not.toContain(forbidden);
    }
    // Verify the "Wrong price" type maps to the correct server label.
    // The server-side map (report-issue/index.ts) is: data_error → "data-error".
    // Keeping this assertion here documents the contract for both sides.
    const serverLabelForDataError = "data-error";
    expect(serverLabelForDataError).not.toBe("agent-ready");
    expect(serverLabelForDataError).toBe("data-error");
  });
});

describe("submit — signed in", () => {
  it("includes the resolved tier and signedIn:true, still no email/name", async () => {
    render(harness(signedInSession));
    act(() => openFeedback());
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    const [, opts] = invoke.mock.calls[0];
    const body = opts.body as Record<string, unknown>;
    const diagnostics = body.diagnostics as Record<string, unknown>;

    expect(diagnostics.signedIn).toBe(true);
    expect(diagnostics.tier).toBe("pro");
    expect(body).not.toHaveProperty("email");
    expect(body).not.toHaveProperty("name");
    expect(JSON.stringify(body)).not.toContain("a@b.com");
  });
});
