import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { timeAgo } from "./timeAgo";

// Pin the current time so relative calculations are deterministic.
const FIXED_NOW = new Date("2026-09-16T12:00:00Z").getTime();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

function secsAgo(n: number) {
  return new Date(FIXED_NOW - n * 1000).toISOString();
}
function minsAgo(n: number) {
  return secsAgo(n * 60);
}
function hoursAgo(n: number) {
  return secsAgo(n * 3600);
}
function daysAgo(n: number) {
  return secsAgo(n * 86400);
}

describe("timeAgo", () => {
  it("returns just now for sub-10-second timestamps", () => {
    expect(timeAgo(secsAgo(5))).toBe("just now");
    expect(timeAgo(secsAgo(0))).toBe("just now");
  });

  it("returns seconds ago for 10–59 seconds", () => {
    expect(timeAgo(secsAgo(15))).toBe("15 seconds ago");
    expect(timeAgo(secsAgo(59))).toBe("59 seconds ago");
  });

  it("returns singular minute for exactly 1 minute", () => {
    expect(timeAgo(minsAgo(1))).toBe("1 minute ago");
  });

  it("returns minutes ago for 2–59 minutes", () => {
    expect(timeAgo(minsAgo(5))).toBe("5 minutes ago");
    expect(timeAgo(minsAgo(59))).toBe("59 minutes ago");
  });

  it("returns singular hour for exactly 1 hour", () => {
    expect(timeAgo(hoursAgo(1))).toBe("1 hour ago");
  });

  it("returns hours ago for 2–23 hours", () => {
    expect(timeAgo(hoursAgo(2))).toBe("2 hours ago");
    expect(timeAgo(hoursAgo(23))).toBe("23 hours ago");
  });

  it("returns singular day for exactly 1 day", () => {
    expect(timeAgo(daysAgo(1))).toBe("1 day ago");
  });

  it("returns days ago for 2–13 days", () => {
    expect(timeAgo(daysAgo(3))).toBe("3 days ago");
    expect(timeAgo(daysAgo(13))).toBe("13 days ago");
  });

  it("returns weeks ago for 14–59 days", () => {
    expect(timeAgo(daysAgo(14))).toBe("2 weeks ago");
    expect(timeAgo(daysAgo(21))).toBe("3 weeks ago");
  });

  it("returns months ago for 60–364 days", () => {
    expect(timeAgo(daysAgo(60))).toBe("2 months ago");
    expect(timeAgo(daysAgo(300))).toBe("10 months ago");
  });

  it("returns years ago for 365+ days", () => {
    expect(timeAgo(daysAgo(365))).toBe("1 year ago");
    expect(timeAgo(daysAgo(730))).toBe("2 years ago");
  });

  it("returns — for null", () => {
    expect(timeAgo(null)).toBe("—");
  });

  it("returns — for undefined", () => {
    expect(timeAgo(undefined)).toBe("—");
  });

  it("returns — for empty string", () => {
    expect(timeAgo("")).toBe("—");
  });

  it("returns — for invalid date string", () => {
    expect(timeAgo("not-a-date")).toBe("—");
  });

  it("accepts a Date object", () => {
    expect(timeAgo(new Date(FIXED_NOW - 3 * 3600 * 1000))).toBe("3 hours ago");
  });
});
