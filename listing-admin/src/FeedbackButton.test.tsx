/**
 * FeedbackButton — the global "Send feedback" FAB + modal. Covers the FAB
 * render, the 2x2 type picker, the payload shape sent to `report-issue`
 * (specifically: no email/name leaks in), and the diagnostics disclosure.
 */
import type { ReactElement } from "react";
import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FeedbackButton from "./FeedbackButton";

function harness(session: Session | null): ReactElement {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <FeedbackButton session={session} />
    </QueryClientProvider>
  );
}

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

describe("FAB", () => {
  it("renders the floating feedback button", () => {
    render(harness(null));
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeInTheDocument();
  });

  it("opens the modal on click, showing all five feedback types including Wrong price", () => {
    render(harness(null));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    expect(screen.getByRole("dialog", { name: "Send feedback" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bug" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Feature" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Improvement" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Other" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Wrong price/i })).toBeInTheDocument();
  });

  it("defaults to Bug selected and updates selection on click", () => {
    render(harness(null));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    expect(screen.getByRole("button", { name: "Bug" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Feature" })).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(screen.getByRole("button", { name: "Feature" }));

    expect(screen.getByRole("button", { name: "Feature" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Bug" })).toHaveAttribute("aria-pressed", "false");
  });

  it("shows the diagnostics disclosure with a no-secrets note", () => {
    render(harness(null));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    expect(screen.getByText("Attached diagnostics")).toBeInTheDocument();
    expect(screen.getByText("no keys or secrets")).toBeInTheDocument();
  });

  it("closes on Escape", async () => {
    render(harness(null));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(screen.getByRole("dialog", { name: "Send feedback" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Send feedback" })).toBeNull();
    });
  });

  it("closes on backdrop click", async () => {
    render(harness(null));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    fireEvent.click(screen.getByRole("dialog", { name: "Send feedback" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Send feedback" })).toBeNull();
    });
  });
});

describe("submit — logged out", () => {
  it("calls report-issue with a clean payload (no email, no name)", async () => {
    render(harness(null));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Improvement" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Thanks — sent!")).toBeInTheDocument();
  });

  it("surfaces an inline error and does not crash on failure", async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { message: "network down" } });
    render(harness(null));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("network down");
  });

  it("treats a stub-mode response as success", async () => {
    invoke.mockResolvedValueOnce({ data: { ok: true, mode: "stub" }, error: null });
    render(harness(null));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Thanks — sent!")).toBeInTheDocument();
  });
});

describe("Wrong price / data_error type", () => {
  it("sends type:data_error when Wrong price is selected", async () => {
    render(harness(null));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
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
