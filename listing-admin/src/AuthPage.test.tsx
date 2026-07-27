/**
 * The generic no-password hint (2026-07-27). A magic-link-only account gets
 * "Invalid login credentials" from GoTrue exactly like a mistyped password, so
 * the hint fires on ANY failed password sign-in and must make no claim about
 * whether the account exists or has a password.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AuthPage from "./AuthPage";

const signInWithPassword = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      signInWithPassword: (...a: unknown[]) => signInWithPassword(...a),
      signInWithOtp: vi.fn(() => Promise.resolve({ error: null })),
      signUp: vi.fn(() => Promise.resolve({ error: null })),
      resetPasswordForEmail: vi.fn(() => Promise.resolve({ error: null })),
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <AuthPage theme="light" setTheme={() => {}} />
    </MemoryRouter>,
  );
}

/** Switch to the password tab and submit a sign-in that fails. */
async function failedSignIn() {
  renderPage();
  fireEvent.click(screen.getByRole("tab", { name: "Password" }));
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "person@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "whatever1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByRole("alert");
}

beforeEach(() => {
  vi.clearAllMocks();
  signInWithPassword.mockResolvedValue({
    error: { message: "Invalid login credentials", code: "invalid_credentials" },
  });
});

describe("failed password sign-in", () => {
  it("shows the mapped error and the hint with both escape hatches", async () => {
    await failedSignIn();
    expect(screen.getByRole("alert")).toHaveTextContent("Incorrect email or password.");
    expect(screen.getByText(/You may not have a password yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Forgot password?" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Email me a sign-in link" }),
    ).toBeInTheDocument();
  });

  it("makes no claim about the account", async () => {
    await failedSignIn();
    const hint = screen.getByText(/You may not have a password yet/).textContent ?? "";
    // "may not" is the whole point — nothing here asserts the account's state.
    expect(hint).toMatch(/may not/);
    expect(hint).not.toMatch(/this account|no account|does not exist|doesn't exist/i);
    expect(hint).not.toContain("person@example.com");
  });

  it("does not show the hint before a sign-in is attempted", () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "Password" }));
    expect(screen.queryByText(/You may not have a password yet/)).toBeNull();
  });

  it("Forgot password? lands in the reset form", async () => {
    await failedSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    expect(screen.getByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
    expect(screen.queryByText(/You may not have a password yet/)).toBeNull();
  });

  it("Email me a sign-in link lands in the magic-link form", async () => {
    await failedSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
    expect(
      screen.getByRole("button", { name: "Send me a sign-in link" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/You may not have a password yet/)).toBeNull();
  });

  it("carries the typed email over to the magic-link form", async () => {
    await failedSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
    expect(screen.getByLabelText("Email")).toHaveValue("person@example.com");
  });
});
