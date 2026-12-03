import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import PriceAlertsPanel, { ALERT_LAUNCH_WEEK_HINT } from "./PriceAlertsPanel";

/**
 * Price-discovery PR 4: while the card is in presale / launch week (day 0-7),
 * the sold + graded alert evaluators pause (migration 20261103000000). The
 * create form stays usable — the alert is paused, not dropped — and shows one
 * hint line saying when alerts start. Day 8 onward, or no release date: no hint.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** UTC calendar date `n` days ago (negative = in the future). */
const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS).toISOString().slice(0, 10);

function renderPanel(releaseDate: string | null, isSealed = false) {
  const mutation = { mutate: vi.fn(), isPending: false } as never;
  render(
    <MemoryRouter>
      <PriceAlertsPanel
        activeFinishes={["Normal"]}
        gradedSummaries={[]}
        cardAlerts={[]}
        createAlert={mutation}
        deleteAlert={mutation}
        tierReady
        alertsAllowed
        totalAlertCount={0}
        alertCap={25}
        sessionUserId="u1"
        userEmail="u1@example.com"
        signInHref="/auth"
        cardId="c1"
        currentTcgCentsForAlertFinish={() => 1000}
        releaseDate={releaseDate}
        isSealed={isSealed}
      />
    </MemoryRouter>,
  );
}

async function openForm() {
  await userEvent.click(screen.getByRole("button", { name: "+ Add alert" }));
  // The form is open and still usable — creation is not blocked.
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
}

describe("PriceAlertsPanel — launch-week alert hint", () => {
  it("shows the hint in launch week (day 3)", async () => {
    renderPanel(daysAgo(3));
    await openForm();
    expect(screen.getByText(ALERT_LAUNCH_WEEK_HINT)).toBeInTheDocument();
    expect(ALERT_LAUNCH_WEEK_HINT).toBe("Alerts for this card start after its launch week (day 8).");
  });

  it("shows the hint on the last launch-week day (day 7)", async () => {
    renderPanel(daysAgo(7));
    await openForm();
    expect(screen.getByText(ALERT_LAUNCH_WEEK_HINT)).toBeInTheDocument();
  });

  it("shows the hint in presale (release in 5 days)", async () => {
    renderPanel(daysAgo(-5));
    await openForm();
    expect(screen.getByText(ALERT_LAUNCH_WEEK_HINT)).toBeInTheDocument();
  });

  it("shows the hint for a sealed product in launch week", async () => {
    renderPanel(daysAgo(2), true);
    await openForm();
    expect(screen.getByText(ALERT_LAUNCH_WEEK_HINT)).toBeInTheDocument();
  });

  it("hides the hint on day 8", async () => {
    renderPanel(daysAgo(8));
    await openForm();
    expect(screen.queryByText(ALERT_LAUNCH_WEEK_HINT)).toBeNull();
  });

  it("hides the hint when there is no release date", async () => {
    renderPanel(null);
    await openForm();
    expect(screen.queryByText(ALERT_LAUNCH_WEEK_HINT)).toBeNull();
  });

  it("does not show the hint before the create form is opened", () => {
    renderPanel(daysAgo(3));
    expect(screen.queryByText(ALERT_LAUNCH_WEEK_HINT)).toBeNull();
  });
});
