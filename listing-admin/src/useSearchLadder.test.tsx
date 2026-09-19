import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSearchLadder } from "./useSearchLadder";

// The dictionary lookup is stubbed: what is under test is the LADDER (tier
// resolution + the two latches), not the RPC, which searchSuggest.test.ts and
// searchTokenDictionary.integration.test.ts cover.
let suggestionFor: ((q: string) => { original: string; corrected: string; rarityValues: string[] } | null) | null = null;
const suggestCalls: { query: string; enabled: boolean }[] = [];
vi.mock("./searchSuggest", () => ({
  useSearchSuggestion: (query: string, enabled: boolean) => {
    suggestCalls.push({ query, enabled });
    return { data: enabled ? (suggestionFor?.(query) ?? null) : undefined };
  },
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  suggestionFor = null;
  suggestCalls.length = 0;
});

type Props = { term: string; scopeKey: string; optedOut?: boolean; enabled?: boolean };

const setup = (props: Props) =>
  renderHook((p: Props) => useSearchLadder(p), { wrapper, initialProps: props });

/** The caller's half of the contract, in one line. */
const report = (result: { current: ReturnType<typeof useSearchLadder> }, empty: boolean) =>
  act(() => {
    result.current.reportResult(true, empty);
  });

describe("useSearchLadder", () => {
  it("starts at tier 0 and stays there when the query finds something", () => {
    const { result } = setup({ term: "mew ex", scopeKey: "s" });
    expect(result.current.tier).toBe(0);
    expect(result.current.name).toBe("mew ex");

    // A non-empty report is a no-op: the tier that found something is pinned,
    // and there is nothing to decide.
    report(result, false);
    expect(result.current.tier).toBe(0);
    expect(result.current.typedExhausted).toBe(false);
    // …and no correction was ever asked for.
    expect(suggestCalls.every((c) => !c.enabled)).toBe(true);
  });

  it("climbs one rung per empty result and then exhausts", () => {
    const { result } = setup({ term: "pika vmax", scopeKey: "s" });
    expect(result.current.tier).toBe(0);

    report(result, true);
    expect(result.current.tier).toBe(1);
    expect(result.current.typedExhausted).toBe(false);

    report(result, true);
    expect(result.current.tier).toBe(2);
    expect(result.current.typedExhausted).toBe(false);

    report(result, true);
    // Past the last rung there is nowhere to climb — the term as typed is done.
    expect(result.current.tier).toBe(2);
    expect(result.current.typedExhausted).toBe(true);
  });

  it("NEVER regresses a tier while the key is unchanged (pagination is safe)", () => {
    const { result, rerender } = setup({ term: "pika vmax", scopeKey: "s" });
    report(result, true);
    report(result, true);
    expect(result.current.tier).toBe(2);

    // Page 2 is a re-render with the same key and a non-empty result. A tier
    // that dropped back here would re-page the grid under the user.
    rerender({ term: "pika vmax", scopeKey: "s" });
    report(result, false);
    expect(result.current.tier).toBe(2);

    // Even a later empty page cannot walk it back.
    report(result, true);
    expect(result.current.tier).toBe(2);
  });

  it("resets to tier 0 when the term changes", () => {
    const { result, rerender } = setup({ term: "pika vmax", scopeKey: "s" });
    report(result, true);
    expect(result.current.tier).toBe(1);

    rerender({ term: "pikachu vmax", scopeKey: "s" });
    // Immediately — in the SAME render, not one effect later, or that render
    // fires a query at the previous term's rung.
    expect(result.current.tier).toBe(0);
  });

  it("resets to tier 0 when the SCOPE changes, so a tier cannot leak across filters", () => {
    const { result, rerender } = setup({ term: "charizard", scopeKey: "set-a" });
    report(result, true);
    report(result, true);
    expect(result.current.tier).toBe(2);

    rerender({ term: "charizard", scopeKey: "set-b" });
    expect(result.current.tier).toBe(0);
    expect(result.current.typedExhausted).toBe(false);
  });

  it("refuses to climb for a term with no tokens", () => {
    // Punctuation only: the same (absent) filter at every tier, so the
    // emptiness is the other filters' doing and climbing is three round trips
    // for one guaranteed answer.
    const { result } = setup({ term: "!!!", scopeKey: "s" });
    report(result, true);
    expect(result.current.tier).toBe(0);
    expect(result.current.typedExhausted).toBe(true);
  });

  it("is inert with a blank term", () => {
    const { result } = setup({ term: "   ", scopeKey: "s" });
    report(result, true);
    expect(result.current.tier).toBe(0);
    expect(result.current.typedExhausted).toBe(false);
    expect(result.current.suggestion).toBeNull();
  });

  it("is inert when disabled (the other catalog mode is showing)", () => {
    suggestionFor = () => ({ original: "charizrd", corrected: "charizard", rarityValues: [] });
    const { result } = setup({ term: "charizrd", scopeKey: "s", enabled: false });
    report(result, true);
    expect(result.current.typedExhausted).toBe(false);
    expect(result.current.suggestion).toBeNull();
  });

  describe("tier 3 — typo correction", () => {
    it("asks only after all three rungs came up empty, then re-enters at tier 0", async () => {
      suggestionFor = (q) =>
        q === "charizrd" ? { original: "charizrd", corrected: "charizard", rarityValues: [] } : null;
      const { result } = setup({ term: "charizrd", scopeKey: "s" });

      report(result, true);
      report(result, true);
      expect(suggestCalls.every((c) => !c.enabled)).toBe(true);

      report(result, true);
      await waitFor(() => expect(result.current.suggestion).not.toBeNull());
      expect(result.current.name).toBe("charizard");
      // The corrected term is a NEW key, so the ladder starts over at the most
      // precise rung rather than inheriting the typed term's exhaustion.
      expect(result.current.tier).toBe(0);
    });

    it("keeps the correction once the corrected search finds rows (anti-loop)", async () => {
      // THE hazard: withdraw the correction because the grid is no longer
      // empty and the typed term is empty again, which re-corrects, forever.
      suggestionFor = (q) =>
        q === "charizrd" ? { original: "charizrd", corrected: "charizard", rarityValues: [] } : null;
      const { result } = setup({ term: "charizrd", scopeKey: "s" });
      report(result, true);
      report(result, true);
      report(result, true);
      await waitFor(() => expect(result.current.suggestion).not.toBeNull());

      report(result, false);
      expect(result.current.suggestion).not.toBeNull();
      expect(result.current.name).toBe("charizard");
      expect(result.current.typedExhausted).toBe(true);
      expect(result.current.tier).toBe(0);

      // And it STAYS. A single snapshot cannot tell a stable correction from
      // one flickering on and off every tick, which is exactly what clearing
      // the exhaustion latch produces — so sample it.
      for (let i = 0; i < 6; i++) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(result.current.suggestion).not.toBeNull();
        expect(result.current.typedExhausted).toBe(true);
      }
    });

    it("keeps the correction even when the CORRECTED search is also empty", async () => {
      // Withdrawing here is the same loop by another route: the typed term is
      // empty, so it would immediately re-correct.
      suggestionFor = (q) =>
        q === "charizrd" ? { original: "charizrd", corrected: "charizard", rarityValues: [] } : null;
      const { result } = setup({ term: "charizrd", scopeKey: "s" });
      report(result, true);
      report(result, true);
      report(result, true);
      await waitFor(() => expect(result.current.suggestion).not.toBeNull());

      report(result, true);
      report(result, true);
      report(result, true);
      expect(result.current.suggestion).not.toBeNull();
      expect(result.current.typedExhausted).toBe(true);
    });

    it("opting out drops the correction and does not re-ask", async () => {
      suggestionFor = (q) =>
        q === "charizrd" ? { original: "charizrd", corrected: "charizard", rarityValues: [] } : null;
      const { result, rerender } = setup({ term: "charizrd", scopeKey: "s" });
      report(result, true);
      report(result, true);
      report(result, true);
      await waitFor(() => expect(result.current.suggestion).not.toBeNull());

      rerender({ term: "charizrd", scopeKey: "s", optedOut: true });
      expect(result.current.suggestion).toBeNull();
      expect(result.current.name).toBe("charizrd");
      // …and going back to a term already known to be exhausted resumes at the
      // LAST rung rather than re-climbing all three for the same answer.
      expect(result.current.tier).toBe(2);
      expect(suggestCalls.at(-1)?.enabled).toBe(false);
    });

    it("re-asks for a different term", async () => {
      suggestionFor = (q) =>
        q === "charizrd"
          ? { original: "charizrd", corrected: "charizard", rarityValues: [] }
          : q === "blastoice"
            ? { original: "blastoice", corrected: "blastoise", rarityValues: [] }
            : null;
      const { result, rerender } = setup({ term: "charizrd", scopeKey: "s" });
      report(result, true);
      report(result, true);
      report(result, true);
      await waitFor(() => expect(result.current.name).toBe("charizard"));

      rerender({ term: "blastoice", scopeKey: "s" });
      // A new term is a clean slate: tier 0, no inherited exhaustion.
      expect(result.current.tier).toBe(0);
      expect(result.current.typedExhausted).toBe(false);
      expect(result.current.suggestion).toBeNull();

      report(result, true);
      report(result, true);
      report(result, true);
      await waitFor(() => expect(result.current.name).toBe("blastoise"));
    });
  });
});
