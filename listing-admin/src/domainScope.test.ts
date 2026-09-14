import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDomain, useDomain, writeDomain } from "./domainScope";

const STORAGE_KEY = "listing-admin-domain";

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
});

describe("domainScope", () => {
  it("defaults to cards with nothing stored", () => {
    expect(readDomain()).toBe("cards");
  });

  it("reads a stored value", () => {
    localStorage.setItem(STORAGE_KEY, "sealed");
    expect(readDomain()).toBe("sealed");
  });

  it("ignores a garbage stored value", () => {
    localStorage.setItem(STORAGE_KEY, "banana");
    expect(readDomain()).toBe("cards");
  });

  it("writeDomain persists and broadcasts a cg:domain event", () => {
    let heard: string | null = null;
    const onEvt = (e: Event) => {
      heard = (e as CustomEvent<string>).detail;
    };
    window.addEventListener("cg:domain", onEvt);
    writeDomain("sealed");
    window.removeEventListener("cg:domain", onEvt);
    expect(localStorage.getItem(STORAGE_KEY)).toBe("sealed");
    expect(heard).toBe("sealed");
  });

  it("useDomain returns the current value and updates on set", () => {
    const { result } = renderHook(() => useDomain());
    expect(result.current[0]).toBe("cards");
    act(() => result.current[1]("sealed"));
    expect(result.current[0]).toBe("sealed");
    expect(readDomain()).toBe("sealed");
  });

  it("useDomain reacts to an external broadcast (another consumer)", () => {
    const { result } = renderHook(() => useDomain());
    act(() => writeDomain("sealed"));
    expect(result.current[0]).toBe("sealed");
  });
});
