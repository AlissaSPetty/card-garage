import {
  clampMaxAttempts,
  classifySoldQueueFailure,
  failureLeaseSeconds,
  PROTECTED_PLATEAU_MAX_AGE_MS,
} from "../../supabase/functions/_shared/listing/sold_queue_failure_policy";

const NOW = Date.parse("2026-07-24T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW - h * 60 * 60 * 1000).toISOString();

const decide = (
  over: Partial<Parameters<typeof classifySoldQueueFailure>[0]> = {},
) =>
  classifySoldQueueFailure({
    priority: 50,
    attempts: 0,
    maxAttempts: 5,
    enqueuedAtIso: hoursAgo(1),
    nowMs: NOW,
    ...over,
  });

describe("clampMaxAttempts", () => {
  it("defaults to 5 when unset, blank, or unparseable", () => {
    expect(clampMaxAttempts(undefined)).toBe(5);
    expect(clampMaxAttempts(null)).toBe(5);
    expect(clampMaxAttempts("   ")).toBe(5);
    expect(clampMaxAttempts("banana")).toBe(5);
  });

  it("clamps to 1..20", () => {
    expect(clampMaxAttempts("0")).toBe(1);
    expect(clampMaxAttempts("-3")).toBe(1);
    expect(clampMaxAttempts("100")).toBe(20);
    expect(clampMaxAttempts(" 7 ")).toBe(7);
  });
});

describe("failureLeaseSeconds", () => {
  it("doubles from a 2-minute base", () => {
    expect(failureLeaseSeconds(1)).toBe(120);
    expect(failureLeaseSeconds(2)).toBe(240);
    expect(failureLeaseSeconds(4)).toBe(960);
  });

  it("clamps at 24 h", () => {
    expect(failureLeaseSeconds(20)).toBe(24 * 60 * 60);
    expect(failureLeaseSeconds(100)).toBe(24 * 60 * 60);
  });
});

describe("classifySoldQueueFailure — below the attempt cap", () => {
  it.each([0, 1, 2, 3])("retries with backoff at attempts=%i", (attempts) => {
    const d = decide({ attempts });
    expect(d.action).toBe("retry");
    expect(d.attempts).toBe(attempts + 1);
    expect(d.leaseSeconds).toBe(failureLeaseSeconds(attempts + 1));
  });

  it("retries protected items the same way below the cap", () => {
    expect(decide({ priority: 99, attempts: 2 }).action).toBe("retry");
    expect(decide({ priority: 200, attempts: 3 }).action).toBe("retry");
  });
});

describe("classifySoldQueueFailure — unprotected at the cap", () => {
  it("dead-letters with the 30-day refresh sink", () => {
    const d = decide({ priority: 75, attempts: 4 });
    expect(d.action).toBe("dead_letter");
    expect(d.attempts).toBe(5);
    expect(d.sinkRefreshDays).toBe(30);
    expect(d.leaseSeconds).toBe(24 * 60 * 60);
  });

  it("dead-letters past the cap too", () => {
    expect(decide({ priority: 0, attempts: 9 }).action).toBe("dead_letter");
  });
});

describe("classifySoldQueueFailure — protected plateau and its expiry", () => {
  // The boundary that would have caught the 2026-07-17 stall: those 53 rows sat
  // at priority 76/200, attempts 4, enqueued a WEEK earlier.
  it("plateaus a protected item 71 h after enqueue", () => {
    const d = decide({ priority: 76, attempts: 4, enqueuedAtIso: hoursAgo(71) });
    expect(d.action).toBe("plateau");
    expect(d.resetAttemptsTo).toBe(4);
    expect(d.leaseSeconds).toBe(6 * 60 * 60);
  });

  it("dead-letters the same item 73 h after enqueue", () => {
    const d = decide({ priority: 76, attempts: 4, enqueuedAtIso: hoursAgo(73) });
    expect(d.action).toBe("dead_letter");
    // 7 days, not 30 — newest-release-set enqueue honours dormancy via
    // next_sold_refresh_at, so a long sink on a hot card has a real cost.
    expect(d.sinkRefreshDays).toBe(7);
  });

  it("treats exactly 72 h as expired", () => {
    const at = new Date(NOW - PROTECTED_PLATEAU_MAX_AGE_MS).toISOString();
    expect(decide({ priority: 76, attempts: 4, enqueuedAtIso: at }).action).toBe(
      "dead_letter",
    );
  });

  it("applies to the CLI's front-of-queue priority as well", () => {
    expect(
      decide({ priority: 200, attempts: 4, enqueuedAtIso: hoursAgo(1) }).action,
    ).toBe("plateau");
    expect(
      decide({ priority: 200, attempts: 4, enqueuedAtIso: hoursAgo(200) }).action,
    ).toBe("dead_letter");
  });

  it("plateaus rather than dead-letters when enqueued_at is unusable", () => {
    // A date-parse regression must not mass-dead-letter the hot tier.
    for (const bad of [null, undefined, "", "not-a-date"]) {
      expect(decide({ priority: 99, attempts: 4, enqueuedAtIso: bad }).action)
        .toBe("plateau");
    }
  });

  it("honours a lowered maxAttempts when clamping the plateau reset", () => {
    const d = decide({
      priority: 99,
      attempts: 0,
      maxAttempts: 1,
      enqueuedAtIso: hoursAgo(1),
    });
    expect(d.action).toBe("plateau");
    expect(d.resetAttemptsTo).toBe(1);
  });
});
