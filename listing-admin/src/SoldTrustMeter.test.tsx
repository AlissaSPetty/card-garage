import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SoldTrustMeter from "./SoldTrustMeter";
import {
  SOLD_COMP_FLAGGED_TITLE,
  type SoldTrustAssessment,
  type SoldTrustReceipt,
} from "./soldCompSource";

afterEach(cleanup);

function assessment(overrides: Partial<SoldTrustAssessment>): SoldTrustAssessment {
  return { tier: "high", label: "High", reasons: ["real eBay sold history"], flagged: false, ...overrides };
}

function receipt(overrides: Partial<SoldTrustReceipt> = {}): SoldTrustReceipt {
  return {
    valueCents: 4120,
    baselineCents: 3850,
    source: "observed",
    confidence: 0.72,
    sampleSize: 4,
    updatedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

describe("SoldTrustMeter", () => {
  it("fills bars to match the tier", () => {
    const { container } = render(<SoldTrustMeter assessment={assessment({ tier: "medium", label: "Medium" })} />);
    expect(container.querySelectorAll(".sold-trust-bar")).toHaveLength(3);
    expect(container.querySelectorAll(".sold-trust-bar--on")).toHaveLength(2);
    expect(screen.getByRole("img", { name: "Medium confidence" })).toBeTruthy();
  });

  it("puts the tier + reasons in the tooltip", () => {
    render(
      <SoldTrustMeter
        assessment={assessment({ tier: "low", label: "Low", reasons: ["asking prices, not sold data", "only 1 sale"] })}
      />,
    );
    expect(screen.getByRole("img").getAttribute("title")).toBe(
      "Low confidence — asking prices, not sold data · only 1 sale",
    );
  });

  it("renders the flagged warning instead of bars", () => {
    const { container } = render(
      <SoldTrustMeter assessment={assessment({ tier: "low", label: "Low", flagged: true })} />,
    );
    expect(container.querySelectorAll(".sold-trust-bar")).toHaveLength(0);
    const el = screen.getByRole("img", { name: "Flagged — outside plausible range" });
    expect(el.getAttribute("title")).toBe(SOLD_COMP_FLAGGED_TITLE);
  });
});

describe("SoldTrustMeter receipt popover", () => {
  it("opens an itemized receipt dialog on click", () => {
    render(
      <SoldTrustMeter
        assessment={assessment({ tier: "medium", label: "Medium" })}
        receipt={receipt()}
      />,
    );
    const btn = screen.getByRole("button", { name: /Medium confidence/ });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(btn);
    const dialog = screen.getByRole("dialog", { name: "How this price was calculated" });
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(dialog.textContent).toContain("$41.20");
    expect(dialog.textContent).toContain("Medium confidence");
    expect(dialog.textContent).toContain("Confidence score: 72%");
    expect(dialog.textContent).toContain("Based on 4 sales.");
    expect(dialog.textContent).toContain(
      "Sanity-checked against the TCGplayer price ($38.50) — within the plausible range.",
    );
  });

  it("words an asking (browse_estimate) sample as listings, not sales", () => {
    render(
      <SoldTrustMeter
        assessment={assessment({ tier: "low", label: "Low", reasons: ["asking prices, not sold data"] })}
        receipt={receipt({ source: "browse_estimate", confidence: null, sampleSize: 25 })}
      />,
    );
    fireEvent.click(screen.getByRole("button"));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Based on 25 listings.");
    expect(dialog.textContent).not.toContain("Based on 25 sales.");
  });

  it("marks thin samples and stale values as confidence-lowering", () => {
    render(
      <SoldTrustMeter
        assessment={assessment({ tier: "low", label: "Low" })}
        receipt={receipt({
          sampleSize: 1,
          updatedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button"));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Based on 1 sale. Thin sample — lowers confidence.");
    expect(dialog.textContent).toContain("Over 21 days old — lowers confidence.");
  });

  it("explains a flagged value with the band and baseline", () => {
    render(
      <SoldTrustMeter
        assessment={assessment({ tier: "low", label: "Low", flagged: true })}
        receipt={receipt({ valueCents: 85800, baselineCents: 100 })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Flagged/ }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain(
      "Outside the plausible range (25%–400%) of the TCGplayer price $1.00 — under review.",
    );
  });

  it("shows a TCGplayer disagreement in the receipt instead of the plausible-range line", () => {
    const disagreement = "Disagrees with TCGplayer market ($3.76) — possible wrong match";
    render(
      <SoldTrustMeter
        assessment={assessment({ reasons: ["sales confirmed via eBay quantity tracking", disagreement], disagreement })}
        receipt={receipt({ valueCents: 950, baselineCents: 376 })}
      />,
    );
    fireEvent.click(screen.getByRole("button"));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain(`⚠ ${disagreement}.`);
    expect(dialog.textContent).not.toContain("within the plausible range");
    expect(dialog.querySelector(".sold-trust-receipt-warn")?.textContent).toContain(disagreement);
  });

  it("says so when there is no baseline to sanity-check against", () => {
    render(<SoldTrustMeter assessment={assessment({})} receipt={receipt({ baselineCents: null })} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("dialog").textContent).toContain(
      "No TCGplayer price available to sanity-check against.",
    );
  });

  it("never propagates the opening click to a wrapping link", () => {
    const onClick = vi.fn();
    render(
      <a href="/card/abc" onClick={onClick}>
        <SoldTrustMeter assessment={assessment({})} receipt={receipt()} />
      </a>,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("closes on Escape, outside pointerdown, and a second click", () => {
    render(<SoldTrustMeter assessment={assessment({})} receipt={receipt()} />);
    const btn = screen.getByRole("button");

    fireEvent.click(btn);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(btn);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(btn);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(btn);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the popover open when clicking inside it", () => {
    render(<SoldTrustMeter assessment={assessment({})} receipt={receipt()} />);
    fireEvent.click(screen.getByRole("button"));
    const dialog = screen.getByRole("dialog");
    fireEvent.pointerDown(dialog);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("links to the price methodology explainer", () => {
    render(<SoldTrustMeter assessment={assessment({})} receipt={receipt()} />);
    fireEvent.click(screen.getByRole("button"));
    const link = screen.getByRole("link", { name: "How we calculate prices →" });
    expect(link.getAttribute("href")).toContain("/how-we-calculate-prices");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });
});
