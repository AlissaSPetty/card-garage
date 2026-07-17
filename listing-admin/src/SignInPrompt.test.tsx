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
  it("opens an anchored dialog with the message and a ?next= sign-in link", () => {
    renderAt("/set?series=SV&set=Foo");
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "add card" }));
    const dialog = screen.getByRole("dialog", { name: "Sign in required" });
    expect(dialog).toHaveTextContent("Sign in to track your collection.");
    expect(screen.getByRole("link", { name: "Sign in →" })).toHaveAttribute(
      "href",
      `/auth?next=${encodeURIComponent("/set?series=SV&set=Foo")}`,
    );
  });

  it("closes on Escape and on outside pointerdown", () => {
    renderAt("/");
    fireEvent.click(screen.getByRole("button", { name: "add card" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "add card" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
