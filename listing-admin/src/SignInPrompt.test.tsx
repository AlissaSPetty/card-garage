import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { useSignInPrompt } from "./SignInPrompt";

function Harness() {
  const prompt = useSignInPrompt("Sign in to track your collection.");
  return (
    <div>
      <button type="button" onClick={prompt.open}>
        add card
      </button>
      {prompt.element}
    </div>
  );
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Harness />
    </MemoryRouter>,
  );
}

describe("useSignInPrompt", () => {
  it("opens a sheet whose account links come back to this page", () => {
    renderAt("/set?series=SV&set=Foo");
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "add card" }));
    expect(screen.getByRole("dialog", { name: "Sign in to track your collection" })).toBeInTheDocument();
    const next = encodeURIComponent("/set?series=SV&set=Foo");
    expect(screen.getByRole("link", { name: "I already have an account" })).toHaveAttribute(
      "href",
      `/auth?next=${next}`,
    );
    expect(screen.getByRole("link", { name: "Create a free account" })).toHaveAttribute(
      "href",
      `/auth?next=${next}&mode=signup`,
    );
  });

  it("closes on Escape and on Keep looking around", () => {
    renderAt("/");
    const open = () => fireEvent.click(screen.getByRole("button", { name: "add card" }));
    open();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Keep looking around" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
