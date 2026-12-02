import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ResearchTabs, { type ResearchTab } from "./ResearchTabs";

const TABS: ResearchTab[] = [
  { id: "history", label: "Price history", panel: <p>history panel</p> },
  { id: "sales", label: "Sales", panel: <p>sales panel</p> },
  { id: "grading", label: "Grading", panel: <p>grading panel</p> },
];

describe("ResearchTabs — initialTabId", () => {
  it("defaults to the first tab when initialTabId is absent", () => {
    render(<ResearchTabs tabs={TABS} />);
    expect(screen.getByRole("tab", { name: "Price history" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("opens the given tab when initialTabId matches one of the tabs", () => {
    render(<ResearchTabs tabs={TABS} initialTabId="sales" />);
    expect(screen.getByRole("tab", { name: "Sales" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Price history" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("falls back to the first tab when initialTabId matches nothing", () => {
    render(<ResearchTabs tabs={TABS} initialTabId="nope" />);
    expect(screen.getByRole("tab", { name: "Price history" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("applies a LATER-arriving initialTabId (async data, e.g. Sales loading after mount)", () => {
    // Mirrors CardDetailPage: initialTabId starts undefined and only resolves
    // to "sales" once the velocity/recent-sales fetch completes.
    function Harness() {
      const [tabId, setTabId] = useState<string | undefined>(undefined);
      return (
        <>
          <button type="button" onClick={() => setTabId("sales")}>
            resolve
          </button>
          <ResearchTabs tabs={TABS} initialTabId={tabId} />
        </>
      );
    }
    render(<Harness />);
    expect(screen.getByRole("tab", { name: "Price history" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "resolve" }));
    expect(screen.getByRole("tab", { name: "Sales" })).toHaveAttribute("aria-selected", "true");
  });

  it("does not override a tab the reader already clicked once initialTabId resolves later", () => {
    function Harness() {
      const [tabId, setTabId] = useState<string | undefined>(undefined);
      return (
        <>
          <button type="button" onClick={() => setTabId("sales")}>
            resolve
          </button>
          <ResearchTabs tabs={TABS} initialTabId={tabId} />
        </>
      );
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("tab", { name: "Grading" }));
    expect(screen.getByRole("tab", { name: "Grading" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("button", { name: "resolve" }));
    // The reader's manual pick stays selected — the auto-open never fires late.
    expect(screen.getByRole("tab", { name: "Grading" })).toHaveAttribute("aria-selected", "true");
  });
});
