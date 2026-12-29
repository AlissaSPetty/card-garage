/**
 * Arrival-state tests for /reset-password (2026-07-27). The page used to render
 * its form unconditionally and only fail on submit; these cover the four states
 * and the inline resend on the invalid panel.
 *
 * The flow is supabase-js's default IMPLICIT grant, so a valid link arrives as
 * `#access_token=…&type=recovery` (hash cleared by the time the page settles)
 * and an expired one as `#error_code=otp_expired` (hash left intact). Both are
 * simulated by seeding window.location.hash before render.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ResetPasswordPage from "./ResetPasswordPage";

vi.mock("./HeroFan", () => ({ default: () => null }));

const getSession = vi.fn();
const updateUser = vi.fn();
const resetPasswordForEmail = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: (...a: unknown[]) => getSession(...a),
      updateUser: (...a: unknown[]) => updateUser(...a),
      resetPasswordForEmail: (...a: unknown[]) => resetPasswordForEmail(...a),
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

function setHash(hash: string) {
  window.location.hash = hash;
}

function renderPage() {
  return render(
    <MemoryRouter>
      <ResetPasswordPage theme="light" setTheme={() => {}} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  setHash("");
  getSession.mockResolvedValue({ data: { session: null } });
  updateUser.mockResolvedValue({ error: null });
  resetPasswordForEmail.mockResolvedValue({ error: null });
});

describe("arrival states", () => {
  it("shows the verifying state while getSession is in flight", () => {
    setHash("#access_token=abc&type=recovery");
    getSession.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText("Verifying your link…")).toBeInTheDocument();
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("shows the form once a session resolves", async () => {
    getSession.mockResolvedValue({ data: { session: { user: { id: "u1" } } } });
    renderPage();
    expect(await screen.findByLabelText("New password")).toBeInTheDocument();
  });

  it("shows the invalid panel — not a form — on a cold visit with no session", async () => {
    renderPage();
    expect(
      await screen.findByText("This link doesn’t work anymore"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("shows the invalid panel from an error hash without asking for a session", async () => {
    setHash("#error=access_denied&error_code=otp_expired&error_description=Email+link+expired");
    renderPage();
    expect(
      await screen.findByText("This link doesn’t work anymore"),
    ).toBeInTheDocument();
    expect(getSession).not.toHaveBeenCalled();
  });
});

describe("the form", () => {
  async function renderReady() {
    getSession.mockResolvedValue({ data: { session: { user: { id: "u1" } } } });
    renderPage();
    await screen.findByLabelText("New password");
  }

  function fill(password: string, confirm: string) {
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: password },
    });
    fireEvent.change(screen.getByLabelText("Type it again"), {
      target: { value: confirm },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save new password" }));
  }

  it("enforces the 8-character minimum before calling Supabase", async () => {
    await renderReady();
    fill("short7c", "short7c");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must be at least 8 characters.",
    );
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("rejects a mismatched confirmation", async () => {
    await renderReady();
    fill("longenough1", "longenough2");
    expect(await screen.findByRole("alert")).toHaveTextContent("Passwords do not match.");
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("shows the success panel after a successful update", async () => {
    await renderReady();
    fill("longenough1", "longenough1");
    expect(await screen.findByText("Your password is changed")).toBeInTheDocument();
    expect(updateUser).toHaveBeenCalledWith({ password: "longenough1" });
  });

  it("runs Supabase errors through friendlyError", async () => {
    await renderReady();
    updateUser.mockResolvedValue({
      error: { message: "New password should be different from the old password.", code: "same_password" },
    });
    fill("longenough1", "longenough1");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That’s already your password. Choose a different one.",
    );
  });
});

describe("inline resend on the invalid panel", () => {
  it("sends a fresh link and confirms it", async () => {
    renderPage();
    await screen.findByText("This link doesn’t work anymore");

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "person@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

    await waitFor(() =>
      expect(resetPasswordForEmail).toHaveBeenCalledWith("person@example.com", {
        redirectTo: `${window.location.origin}/reset-password`,
      }),
    );
    expect(await screen.findByText("Check your email")).toBeInTheDocument();
  });

  it("requires an email address", async () => {
    renderPage();
    await screen.findByText("This link doesn’t work anymore");
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Please enter your email address.",
    );
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
  });
});
