import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AdminTabs from "./AdminTabs";

function Tabs() {
  const [active, setActive] = useState<"a" | "b" | "c">("a");
  return (
    <AdminTabs
      active={active}
      onSelect={setActive}
      tabs={[
        { id: "a", label: "A", panel: <p>panel a</p> },
        { id: "b", label: "B", badge: <>{" "}<span>7</span></>, panel: <p>panel b</p> },
        { id: "c", label: "C", panel: <p>panel c</p> },
      ]}
    />
  );
}

describe("AdminTabs", () => {
  it("mounts only the active panel, and ties it to its tab", () => {
    render(<Tabs />);
    fireEvent.click(screen.getByRole("tab", { name: "B 7" }));
    expect(screen.queryByText("panel a")).toBeNull();
    const tab = screen.getByRole("tab", { selected: true });
    const panel = screen.getByRole("tabpanel", { name: "B 7" });
    expect(panel).toHaveTextContent("panel b");
    expect(tab).toHaveAttribute("aria-controls", panel.id);
    expect(screen.getAllByRole("tab").filter((t) => t.hasAttribute("aria-controls"))).toEqual([tab]);
    expect(screen.getAllByRole("tab").map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("moves focus and selection with the arrows, Home and End (AC-3.3)", () => {
    render(<Tabs />);
    screen.getByRole("tab", { name: "A" }).focus();
    for (const [key, name] of [
      ["ArrowLeft", "C"], ["ArrowRight", "A"], ["ArrowRight", "B 7"], ["End", "C"], ["Home", "A"], ["x", "A"],
    ]) {
      fireEvent.keyDown(document.activeElement!, { key });
      const tab = screen.getByRole("tab", { selected: true });
      expect(tab).toHaveTextContent(name);
      expect(document.activeElement).toBe(tab);
    }
  });
});
