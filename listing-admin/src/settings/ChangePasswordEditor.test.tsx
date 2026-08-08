/**
 * ChangePasswordEditor — the /settings inline password card (2026-08-08,
 * replacing AccountPasswordSection). secure_password_change=true means GoTrue
 * may or may not demand a reauthentication nonce depending on how recently the
 * session authenticated, so both branches are covered; the component is written
 * to be correct either way.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChangePasswordEditor from "./ChangePasswordEditor";

const updateUser = vi.fn();
const reauthenticate = vi.fn();

vi.mock("../supabaseClient", () => ({
  supabase: {
    auth: {
      updateUser: (...a: unknown[]) => updateUser(...a),
      reauthenticate: (...a: unknown[]) => reauthenticate(...a),
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

const onDone = vi.fn();
const onCancel = vi.fn();

function fillAndSave(password = "longenough1", confirm = password) {
  fireEvent.change(screen.getByLabelText("New password"), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText("Confirm new password"), {
    target: { value: confirm },
  });
  fireEvent.click(screen.getByRole("button", { name: "Update password" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  updateUser.mockResolvedValue({ error: null });
  reauthenticate.mockResolvedValue({ error: null });
});

describe("direct success path", () => {
  it("saves the password without a nonce and calls onDone", async () => {
    render(<ChangePasswordEditor onDone={onDone} onCancel={onCancel} />);
    fillAndSave();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(updateUser).toHaveBeenCalledWith({ password: "longenough1" });
    expect(reauthenticate).not.toHaveBeenCalled();
  });
});

describe("reauthentication nonce path", () => {
  it("requests a code, reveals the field, then retries with the nonce", async () => {
    updateUser.mockResolvedValueOnce({
      error: { message: "Reauthentication required", code: "reauthentication_needed" },
    });
    render(<ChangePasswordEditor onDone={onDone} onCancel={onCancel} />);
    fillAndSave();

    await waitFor(() => expect(reauthenticate).toHaveBeenCalled());
    expect(await screen.findByLabelText("6-digit code")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("6-digit code"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() =>
      expect(updateUser).toHaveBeenLastCalledWith({
        password: "longenough1",
        nonce: "123456",
      }),
    );
    expect(onDone).toHaveBeenCalled();
  });

  it("surfaces a failure to send the code", async () => {
    updateUser.mockResolvedValueOnce({
      error: { message: "Reauthentication required", code: "reauthentication_needed" },
    });
    reauthenticate.mockResolvedValue({
      error: { message: "email rate limit exceeded", code: "over_email_send_rate_limit" },
    });
    render(<ChangePasswordEditor onDone={onDone} onCancel={onCancel} />);
    fillAndSave();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many emails sent");
    expect(screen.queryByLabelText("6-digit code")).toBeNull();
  });
});

describe("validation", () => {
  it("enforces the minimum before calling Supabase", async () => {
    render(<ChangePasswordEditor onDone={onDone} onCancel={onCancel} />);
    fillAndSave("short7c");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must be at least 8 characters.",
    );
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("rejects a mismatched confirmation", async () => {
    render(<ChangePasswordEditor onDone={onDone} onCancel={onCancel} />);
    fillAndSave("longenough1", "longenough2");
    expect(await screen.findByRole("alert")).toHaveTextContent("Passwords do not match.");
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("maps other GoTrue errors through friendlyError", async () => {
    updateUser.mockResolvedValue({
      error: { message: "raw prose", code: "same_password" },
    });
    render(<ChangePasswordEditor onDone={onDone} onCancel={onCancel} />);
    fillAndSave();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That's already your password",
    );
  });
});
