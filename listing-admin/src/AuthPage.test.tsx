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

vi.mock("./HeroFan", () => ({ default: () => null }));

const signInWithPassword = vi.fn();
const signUp = vi.fn((..._a: unknown[]) => Promise.resolve({ error: null }));

vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      signInWithPassword: (...a: unknown[]) => signInWithPassword(...a),
      signInWithOtp: vi.fn(() => Promise.resolve({ error: null })),
      signUp: (...a: unknown[]) => signUp(...a),
      resetPasswordForEmail: vi.fn(() => Promise.resolve({ error: null })),
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

function renderPage(path = "/auth") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthPage theme="light" setTheme={() => {}} />
    </MemoryRouter>,
  );
}

/** Switch to the password tab and submit a sign-in that fails. */
async function failedSignIn() {
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Password" }));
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
    expect(screen.getByRole("button", { name: "Forgot your password?" })).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole("button", { name: "Password" }));
    expect(screen.queryByText(/You may not have a password yet/)).toBeNull();
  });

  it("Forgot password? lands in the reset form", async () => {
    await failedSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Forgot your password?" }));
    expect(screen.getByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
    expect(screen.queryByText(/You may not have a password yet/)).toBeNull();
  });

  it("Email me a sign-in link lands in the magic-link form", async () => {
    await failedSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
    expect(
      screen.getByRole("button", { name: "Email me a sign-in link" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/You may not have a password yet/)).toBeNull();
  });

  it("carries the typed email over to the magic-link form", async () => {
    await failedSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
    expect(screen.getByLabelText("Email")).toHaveValue("person@example.com");
  });
});

describe("sign-up inline password guidance (issue #11)", () => {
  /** Switch to the password tab and open the Create account form. */
  function openSignUp() {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Password" }));
    fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
  }

  it("shows the minimum-length hint on the Create account form", () => {
    openSignUp();
    expect(screen.getByText(/At least 8 characters/i)).toBeInTheDocument();
  });

  it("does not show the min-length hint on the Sign in form", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Password" }));
    expect(screen.queryByText(/At least 8 characters/i)).toBeNull();
  });

  it("shows a strength label once a password is typed", () => {
    openSignUp();
    // No meter until something is typed.
    expect(screen.queryByText(/^Weak$|^Fair$|^Good$|^Strong$/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "abc" } });
    expect(screen.getByText("Weak")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Abcdefgh1!xyz9" },
    });
    expect(screen.getByText("Strong")).toBeInTheDocument();
  });

  it("gives live match feedback as the confirm field is typed", () => {
    openSignUp();
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2000" } });
    // Nothing until the confirm field has content.
    expect(screen.queryByText(/Passwords/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Type it again"), {
      target: { value: "hunter" },
    });
    expect(screen.getByText(/Passwords don’t match yet/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Type it again"), {
      target: { value: "hunter2000" },
    });
    expect(screen.getByText(/Passwords match/)).toBeInTheDocument();
  });

  it("blocks a too-short password on submit with shared copy, without calling signUp", () => {
    openSignUp();
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "new@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "short1" } });
    fireEvent.change(screen.getByLabelText("Type it again"), {
      target: { value: "short1" },
    });
    fireEvent.click(screen.getByLabelText(/I agree to the/));
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Password must be at least 8 characters.",
    );
    expect(signUp).not.toHaveBeenCalled();
  });
});

describe("arriving from “Create a free account”", () => {
  it("opens on the create-account form and names the waiting card", () => {
    sessionStorage.setItem(
      "cg:pending-add",
      JSON.stringify({ card: { id: "c1", name: "Mew" }, kind: "add", at: Date.now() }),
    );
    renderPage("/auth?mode=signup&next=%2Fsets");
    expect(screen.getByRole("heading", { name: "Create your account" })).toBeInTheDocument();
    expect(screen.getByText("We’ll add Mew once you’re in.")).toBeInTheDocument();
    sessionStorage.clear();
  });
});
