import { describe, it, expect } from "vitest";
import { failedGroupEffectivelyAcked, type FailedGroupAckFields } from "./failedGroupAck";

// The pin predicate the admin panel uses to decide the unacked badge count, the
// per-row styling and the ack/un-ack affordance. It MUST agree with the SQL the
// digest uses (`acknowledged_at is not null and acknowledged_error is not
// distinct from last_error`) — the DB-integration test + the digest.sql script
// cover the SQL side; this covers the TS mirror in CI.

const row = (o: Partial<FailedGroupAckFields>): FailedGroupAckFields => ({
  acknowledged_at: null,
  acknowledged_error: null,
  last_error: null,
  ...o,
});

describe("failedGroupEffectivelyAcked", () => {
  it("is false for a never-acknowledged row (acknowledged_at null)", () => {
    expect(
      failedGroupEffectivelyAcked(row({ last_error: "plausibility: refused" })),
    ).toBe(false);
  });

  it("acknowledged_at gates first — a leftover matching pin does not count while acknowledged_at is null", () => {
    expect(
      failedGroupEffectivelyAcked(
        row({ acknowledged_at: null, acknowledged_error: "x", last_error: "x" }),
      ),
    ).toBe(false);
  });

  it("is true when acked and the pin matches the current error", () => {
    expect(
      failedGroupEffectivelyAcked(
        row({
          acknowledged_at: "2026-08-26T00:00:00Z",
          acknowledged_error: "plausibility: refused",
          last_error: "plausibility: refused",
        }),
      ),
    ).toBe(true);
  });

  it("EXPIRES the ack when the group starts failing a different way (pin mismatch)", () => {
    expect(
      failedGroupEffectivelyAcked(
        row({
          acknowledged_at: "2026-08-26T00:00:00Z",
          acknowledged_error: "plausibility: refused",
          last_error: "group_2214_prices_fetch: 502 Bad Gateway",
        }),
      ),
    ).toBe(false);
  });

  it("is true when acked with both errors null (a group that failed with no message)", () => {
    expect(
      failedGroupEffectivelyAcked(
        row({ acknowledged_at: "2026-08-26T00:00:00Z", acknowledged_error: null, last_error: null }),
      ),
    ).toBe(true);
  });

  it("is false when the pin is null but the current error is text (null-safe, matches SQL)", () => {
    expect(
      failedGroupEffectivelyAcked(
        row({ acknowledged_at: "2026-08-26T00:00:00Z", acknowledged_error: null, last_error: "shape_mismatch" }),
      ),
    ).toBe(false);
  });

  it("is false when the pin is text but the current error went null", () => {
    expect(
      failedGroupEffectivelyAcked(
        row({ acknowledged_at: "2026-08-26T00:00:00Z", acknowledged_error: "shape_mismatch", last_error: null }),
      ),
    ).toBe(false);
  });
});
