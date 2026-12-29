import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "./toast";

const undo = vi.fn();
function Buttons() {
  const { addToast } = useToast();
  return (
    <>
      <button onClick={() => addToast("Saved")}>plain</button>
      <button onClick={() => addToast("Added", { label: "Undo", onClick: undo })}>undoable</button>
    </>
  );
}
beforeEach(() => {
  vi.useFakeTimers();
  render(<ToastProvider><Buttons /></ToastProvider>);
});
afterEach(() => {
  vi.useRealTimers();
  undo.mockClear();
});
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

it("goes away by itself, later when it has a button", () => {
  fireEvent.click(screen.getByText("plain"));
  fireEvent.click(screen.getByText("undoable"));
  wait(5000);
  expect(screen.queryByText("Saved")).toBeNull();
  expect(screen.getByText("Added")).toBeInTheDocument();
  wait(4000);
  expect(screen.queryByText("Added")).toBeNull();
});

it("stays while its button has focus, then counts again", () => {
  fireEvent.click(screen.getByText("undoable"));
  const button = screen.getByRole("button", { name: "Undo" });
  act(() => button.focus());
  wait(60_000);
  expect(button).toBeInTheDocument();
  act(() => button.blur());
  wait(8000);
  expect(screen.queryByText("Added")).toBeNull();
});

it("Undo runs once and closes the toast", () => {
  fireEvent.click(screen.getByText("undoable"));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(undo).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Added")).toBeNull();
});
