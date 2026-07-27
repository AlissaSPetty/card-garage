/**
 * The /settings password section (2026-07-27). `secure_password_change = true`
 * means GoTrue may or may not demand a reauthentication nonce depending on how
 * recently the session authenticated, so both branches are covered here — the
 * component is written to be correct either way.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AccountPasswordSection from "./AccountPasswordSection";

const updateUser = vi.fn();
const reauthenticate = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      updateUser: (...a: unknown[]) => updateUser(...a),
      reauthenticate: (...a: unknown[]) => reauthenticate(...a),
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

function fillAndSave(password = "longenough1", confirm = password) {
  fireEvent.change(screen.getByLabelText("New password"), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText("Confirm password"), {
    target: { value: confirm },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save password" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  updateUser.mockResolvedValue({ error: null });
  reauthenticate.mockResolvedValue({ error: null });
});

describe("direct success path", () => {
  it("saves the password without a nonce", async () => {
    render(<AccountPasswordSection />);
    fillAndSave();
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Your password has been saved.",
    );
    expect(updateUser).toHaveBeenCalledWith({ password: "longenough1" });
    expect(reauthenticate).not.toHaveBeenCalled();
  });

  it("uses neutral copy that never claims a password exists", () => {
    render(<AccountPasswordSection />);
    const body = screen.getByText(/Set the password you use to sign in/).textContent ?? "";
    expect(body).toMatch(/or change the one you have/);
    expect(body).not.toMatch(/you have no password|you don't have a password/i);
  });
});

describe("reauthentication nonce path", () => {
  it("requests a code, reveals the field, then retries with the nonce", async () => {
    updateUser.mockResolvedValueOnce({
      error: { message: "Reauthentication required", code: "reauthentication_needed" },
    });
    render(<AccountPasswordSection />);
    fillAndSave();

    await waitFor(() => expect(reauthenticate).toHaveBeenCalled());
    expect(await screen.findByLabelText("6-digit code")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("6-digit code");

    fireEvent.change(screen.getByLabelText("6-digit code"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));

    await waitFor(() =>
      expect(updateUser).toHaveBeenLastCalledWith({
        password: "longenough1",
        nonce: "123456",
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Your password has been saved.",
    );
  });

  it("requires the code once the field is revealed", async () => {
    updateUser.mockResolvedValueOnce({
      error: { message: "Reauthentication required", code: "reauthentication_needed" },
    });
    render(<AccountPasswordSection />);
    fillAndSave();
    await screen.findByLabelText("6-digit code");

    updateUser.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Please enter the 6-digit code",
    );
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("surfaces a failure to send the code", async () => {
    updateUser.mockResolvedValueOnce({
      error: { message: "Reauthentication required", code: "reauthentication_needed" },
    });
    reauthenticate.mockResolvedValue({
      error: { message: "email rate limit exceeded", code: "over_email_send_rate_limit" },
    });
    render(<AccountPasswordSection />);
    fillAndSave();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many emails sent");
    expect(screen.queryByLabelText("6-digit code")).toBeNull();
  });
});

describe("validation", () => {
  it("enforces the 8-character minimum before calling Supabase", async () => {
    render(<AccountPasswordSection />);
    fillAndSave("short7c");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must be at least 8 characters.",
    );
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("rejects a mismatched confirmation", async () => {
    render(<AccountPasswordSection />);
    fillAndSave("longenough1", "longenough2");
    expect(await screen.findByRole("alert")).toHaveTextContent("Passwords do not match.");
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("maps other GoTrue errors through friendlyError", async () => {
    updateUser.mockResolvedValue({
      error: { message: "raw prose", code: "same_password" },
    });
    render(<AccountPasswordSection />);
    fillAndSave();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That's already your password",
    );
  });
});
