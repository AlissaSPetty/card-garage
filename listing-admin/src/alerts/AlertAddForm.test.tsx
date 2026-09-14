import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AlertAddForm from "./AlertAddForm";
import type { AlertRow } from "./alertsModel";

/**
 * Phase 7 (UI overhaul D9 / deferral B4): the create form offers a $/% unit
 * toggle, but the % option is DISABLED — `alert_subscriptions` has only a
 * `threshold_cents` column, so a percent alert has nowhere to persist. These
 * cases pin that the % control is present-but-disabled and that submitting the
 * form only ever creates a dollar (sold_above / sold_below) alert.
 */

function row(over: Partial<AlertRow> = {}): AlertRow {
  return {
    cardId: "c1",
    name: "Charizard",
    subtitle: "125/197 · Base",
    imageUrl: null,
    isSealed: false,
    currentPriceCents: 21200,
    deltaCents: null,
    sampleSize: 8,
    source: "pokemonpricetracker",
    tcgBaselineCents: 20000,
    primaryFinish: "Normal",
    chips: [],
    seriesValues: [],
    hasUp: false,
    hasDown: false,
    lastTriggeredAt: null,
    ...over,
  };
}

function makeCreateAlert() {
  const mutate = vi.fn((_vars: unknown, opts?: { onSuccess?: () => void }) => {
    opts?.onSuccess?.();
  });
  return { mutate, isPending: false } as never as ReturnType<
    typeof import("../useAlerts").useCreateAlert
  > & { mutate: typeof mutate };
}

function renderForm(createAlert = makeCreateAlert()) {
  const onDone = vi.fn();
  render(
    <AlertAddForm
      row={row()}
      createAlert={createAlert}
      costBasisByKey={new Map()}
      onDone={onDone}
    />,
  );
  return { createAlert, onDone };
}

describe("AlertAddForm — % target option is present but disabled", () => {
  it("renders a % button that is disabled and aria-disabled", () => {
    renderForm();
    const pct = screen.getByRole("button", { name: "%" });
    expect(pct).toBeDisabled();
    expect(pct).toHaveAttribute("aria-disabled", "true");
    expect(pct).toHaveAttribute("aria-pressed", "false");
  });

  it("shows a visible 'coming soon' reason for the % option", () => {
    renderForm();
    expect(screen.getByText(/% targets are coming soon/i)).toBeInTheDocument();
  });

  it("keeps the $ option active and enabled", () => {
    renderForm();
    const dollar = screen.getByRole("button", { name: "$" });
    expect(dollar).not.toBeDisabled();
    expect(dollar).toHaveAttribute("aria-pressed", "true");
  });
});

describe("AlertAddForm — submit only ever creates a dollar alert", () => {
  it("creates a sold_above alert with threshold_cents (no percent field) on submit", async () => {
    const { createAlert } = renderForm();
    // Default threshold seeds from currentPriceCents (212.00). Submit as-is.
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(createAlert.mutate).toHaveBeenCalledTimes(1);
    const vars = createAlert.mutate.mock.calls[0][0] as Record<string, unknown>;
    expect(vars).toEqual({
      cardId: "c1",
      cardType: "Normal",
      alertKind: "sold_above",
      thresholdCents: 21200,
    });
    // Belt-and-suspenders: nothing percent-shaped leaks into the payload.
    expect(Object.keys(vars)).not.toContain("thresholdPct");
    expect(Object.keys(vars)).not.toContain("percent");
  });

  it("creates a sold_below alert when the BELOW direction is chosen", async () => {
    const { createAlert } = renderForm();
    await userEvent.click(screen.getByRole("button", { name: "↓ BELOW" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    const vars = createAlert.mutate.mock.calls[0][0] as Record<string, unknown>;
    expect(vars.alertKind).toBe("sold_below");
    expect(vars.thresholdCents).toBe(21200);
  });
});
