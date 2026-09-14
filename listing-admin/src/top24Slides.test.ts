import { describe, expect, it } from "vitest";
import {
  TOP24_ITEMS_PER_SLIDE,
  TOP24_MAX_SLIDES,
  TOP24_MAX_ITEMS,
  slideCount,
  clampSlideIndex,
  slideItems,
  canGoPrev,
  canGoNext,
  nextSlideForKey,
  swipeTarget,
} from "./top24Slides";

describe("slideCount", () => {
  it("is zero for no items (empty state, not a blank slide)", () => {
    expect(slideCount(0)).toBe(0);
    expect(slideCount(-3)).toBe(0);
  });
  it("fills only the slides the items need", () => {
    expect(slideCount(1)).toBe(1);
    expect(slideCount(6)).toBe(1);
    expect(slideCount(7)).toBe(2);
    expect(slideCount(12)).toBe(2);
    expect(slideCount(13)).toBe(3);
  });
  it("caps at four slides even past 24 items", () => {
    expect(slideCount(24)).toBe(TOP24_MAX_SLIDES);
    expect(slideCount(100)).toBe(TOP24_MAX_SLIDES);
  });
  it("has consistent constants", () => {
    expect(TOP24_ITEMS_PER_SLIDE).toBe(6);
    expect(TOP24_MAX_ITEMS).toBe(24);
  });
});

describe("clampSlideIndex (reset-on-shrink)", () => {
  it("keeps a valid index", () => {
    expect(clampSlideIndex(2, 4)).toBe(2);
  });
  it("pulls an out-of-range index back to the last slide when the list shrinks", () => {
    // was on slide 4 (index 3), domain toggled and now only 2 slides exist
    expect(clampSlideIndex(3, 2)).toBe(1);
  });
  it("floors at 0 and returns 0 with no slides", () => {
    expect(clampSlideIndex(-1, 4)).toBe(0);
    expect(clampSlideIndex(5, 0)).toBe(0);
  });
});

describe("slideItems", () => {
  const items = Array.from({ length: 14 }, (_, i) => i);
  it("returns six items per full slide", () => {
    expect(slideItems(items, 0)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(slideItems(items, 1)).toEqual([6, 7, 8, 9, 10, 11]);
  });
  it("returns the partial tail on the last slide", () => {
    expect(slideItems(items, 2)).toEqual([12, 13]);
  });
});

describe("boundaries", () => {
  it("prev disabled at the first slide, next disabled at the last", () => {
    expect(canGoPrev(0)).toBe(false);
    expect(canGoPrev(1)).toBe(true);
    expect(canGoNext(3, 4)).toBe(false);
    expect(canGoNext(2, 4)).toBe(true);
  });
});

describe("nextSlideForKey", () => {
  it("arrows step and stop at the ends", () => {
    expect(nextSlideForKey("ArrowRight", 0, 3)).toBe(1);
    expect(nextSlideForKey("ArrowRight", 2, 3)).toBe(2); // clamped at last
    expect(nextSlideForKey("ArrowLeft", 1, 3)).toBe(0);
    expect(nextSlideForKey("ArrowLeft", 0, 3)).toBe(0); // clamped at first
  });
  it("Home/End jump to the extremes", () => {
    expect(nextSlideForKey("Home", 2, 3)).toBe(0);
    expect(nextSlideForKey("End", 0, 3)).toBe(2);
  });
  it("ignores non-navigation keys", () => {
    expect(nextSlideForKey("Enter", 1, 3)).toBeNull();
    expect(nextSlideForKey("a", 1, 3)).toBeNull();
  });
});

describe("swipeTarget", () => {
  it("ignores swipes under the threshold", () => {
    expect(swipeTarget(-20, 1, 3)).toBe(1);
  });
  it("advances on a left swipe, goes back on a right swipe", () => {
    expect(swipeTarget(-60, 0, 3)).toBe(1);
    expect(swipeTarget(60, 2, 3)).toBe(1);
  });
  it("clamps at the ends", () => {
    expect(swipeTarget(-60, 2, 3)).toBe(2);
    expect(swipeTarget(60, 0, 3)).toBe(0);
  });
});
