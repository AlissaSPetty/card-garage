/** Behaviour of the redesign kit: focus, Esc, ownership marks, purchase gating. */
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ArtViewer,
  CardTile,
  ConfirmSheet,
  Delta,
  Segmented,
  Sheet,
  Unlock,
} from "./index";

const native = vi.hoisted(() => ({ purchasesAllowed: true }));
vi.mock("../nativePlatform", async (orig) => ({
  ...(await orig<typeof import("../nativePlatform")>()),
  purchasesAllowed: () => native.purchasesAllowed,
}));
afterEach(() => {
  native.purchasesAllowed = true;
});

const tab = (shiftKey = false) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Tab", shiftKey });
const esc = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

describe("Sheet", () => {
  function Demo({ canClose = true }: { canClose?: boolean }) {
    const [open, setOpen] = useState(false);
    const [inner, setInner] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>opener</button>
        <Sheet open={open} onClose={() => setOpen(false)} title="Filters" canClose={canClose}>
          <button onClick={() => setInner(true)}>first</button>
          <Sheet open={inner} onClose={() => setInner(false)} title="Inner">
            <button>inner button</button>
          </Sheet>
        </Sheet>
      </>
    );
  }
  function open(canClose?: boolean) {
    render(<Demo canClose={canClose} />);
    const opener = screen.getByText("opener");
    opener.focus();
    fireEvent.click(opener);
    return opener;
  }

  it("moves focus in, keeps Tab in, and gives focus back on Esc", () => {
    const opener = open();
    const dialog = screen.getByRole("dialog", { name: "Filters" });
    expect(dialog).toHaveFocus();
    const first = screen.getByText("first");
    const close = screen.getByRole("button", { name: "Close" });
    close.focus();
    tab();
    expect(first).toHaveFocus();
    tab(true);
    expect(close).toHaveFocus();
    esc();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("locks the page only while open", () => {
    open();
    expect(document.documentElement).toHaveClass("cx-locked");
    esc();
    expect(document.documentElement).not.toHaveClass("cx-locked");
  });

  it("one Esc closes only the top sheet", () => {
    open();
    fireEvent.click(screen.getByText("first"));
    expect(screen.getAllByRole("dialog")).toHaveLength(2);
    esc();
    expect(screen.getByRole("dialog", { name: "Filters" })).toBeInTheDocument();
    esc();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on the backdrop but not on a press that began inside", () => {
    open();
    const scrim = document.querySelector(".cx-scrim") as HTMLElement;
    fireEvent.mouseDown(screen.getByRole("dialog"));
    fireEvent.click(scrim);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.mouseDown(scrim);
    fireEvent.click(scrim);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("canClose={false} ignores Esc and the backdrop", () => {
    open(false);
    esc();
    fireEvent.click(document.querySelector(".cx-scrim") as HTMLElement);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("ConfirmSheet", () => {
  it("stays off until the word is typed", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmSheet open title="Delete account?" confirmLabel="Delete" typedWord="DELETE" danger onConfirm={onConfirm} onClose={() => {}} />,
    );
    const button = screen.getByRole("button", { name: "Delete" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), { target: { value: "DELETE" } });
    fireEvent.click(button);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("a dangerous one starts on the way out", () => {
    render(<ConfirmSheet open title="Remove?" confirmLabel="Remove" cancelLabel="Keep it" danger onConfirm={() => {}} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Keep it" })).toHaveFocus();
  });
});

describe("CardTile", () => {
  const tile = (props: Partial<Parameters<typeof CardTile>[0]>) =>
    render(
      <MemoryRouter>
        <CardTile name="Pikachu" to="/card/1" price="$4.00" onAdd={() => {}} {...props} />
      </MemoryRouter>,
    );

  it("not owned: a + button, no check", () => {
    const onAdd = vi.fn();
    tile({ onAdd });
    expect(screen.queryByText("In your collection")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add Pikachu" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("owned: the check, spoken too, and no + button", () => {
    tile({ owned: true, quantity: 2 });
    expect(screen.getByText("In your collection")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("link")).toHaveTextContent("Pikachu ×2");
  });
});

describe("Unlock", () => {
  const unlock = (trialAvailable?: boolean) =>
    render(
      <MemoryRouter>
        <Unlock trialAvailable={trialAvailable}>See a year of prices.</Unlock>
      </MemoryRouter>,
    );

  it("offers the trial on the web, or the price once the trial is used", () => {
    const { unmount } = unlock();
    expect(screen.getByRole("link", { name: "Try it free for 14 days" })).toHaveAttribute(
      "href",
      "/settings#set-sec-plan",
    );
    unmount();
    unlock(false);
    expect(screen.getByRole("link", { name: "Unlock for $12 a month" })).toBeInTheDocument();
    expect(screen.queryByText(/free|trial/i)).toBeNull();
  });

  it("in the iPhone app says one neutral line: no price, trial or link", () => {
    native.purchasesAllowed = false;
    const { container } = unlock();
    expect(container).toHaveTextContent(/^This is part of a paid plan\.$/);
    expect(container.querySelector("a, button")).toBeNull();
  });
});

describe("small pieces", () => {
  it("ArtViewer opens full screen and Esc returns to the card", () => {
    render(<ArtViewer imageUrl="https://example.com/a.jpg" name="Pikachu" />);
    const button = screen.getByRole("button");
    button.focus();
    fireEvent.click(button);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    esc();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("Segmented marks the choice", () => {
    const onChange = vi.fn();
    render(
      <Segmented label="Show" value="cards" onChange={onChange} options={[{ value: "cards", label: "Cards" }, { value: "boxes", label: "Boxes" }]} />,
    );
    expect(screen.getByRole("button", { name: "Cards" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Boxes" }));
    expect(onChange).toHaveBeenCalledWith("boxes");
  });

  it("a fall is never red", () => {
    const { container } = render(<Delta cents={-500} />);
    expect(container.querySelector(".cx-delta--down")).not.toBeNull();
  });
});
