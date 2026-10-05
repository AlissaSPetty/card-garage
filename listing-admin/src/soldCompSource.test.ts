import { describe, expect, it } from "vitest";
import {
  isAskingSource,
  isRealSoldSource,
  PPT_CHEAP_LINE_CENTS,
  PPT_CHEAP_MAX_RATIO,
  pptCheapInflated,
  soldCompCappedAtTcg,
  soldCompFinishBaselineCents,
  soldCompFlagged,
  soldCompFlaggedForFinish,
  soldCompFlagReason,
  soldCompRealSoldTrusted,
  soldMetaDescriptionPhrase,
  soldSampleCountLabel,
  soldSourceMeta,
  soldSourceTooltip,
  soldTrustAssessment,
  soldTrustFor,
  soldTrustTooltip,
  SOLD_COMP_RATIO_MAX,
  SOLD_COMP_RATIO_MIN,
  SOLD_COMP_TRUST_MAX_RATIO,
  SOLD_COMP_TRUST_MIN_SAMPLE,
  THIN_SAMPLE_MIN,
} from "./soldCompSource";

// Mirrors SQL public.sold_comp_ratio_ok() (migration 20260702130000).
// If these bounds change, the SQL function must change in the same PR.
describe("soldCompFlagged", () => {
  it("is not flagged inside the plausible band", () => {
    expect(soldCompFlagged(1000, 1000)).toBe(false); // ratio 1.0
    expect(soldCompFlagged(250, 1000)).toBe(false); // ratio 0.25 (inclusive)
    expect(soldCompFlagged(4000, 1000)).toBe(false); // ratio 4.0 (inclusive)
  });

  it("flags implausibly low and high comps", () => {
    expect(soldCompFlagged(249, 1000)).toBe(true); // below 0.25
    expect(soldCompFlagged(4001, 1000)).toBe(true); // above 4.0
    expect(soldCompFlagged(99900, 500)).toBe(true); // $999 comp on a $5 card
  });

  it("never flags without a comp or a baseline", () => {
    expect(soldCompFlagged(null, 1000)).toBe(false);
    expect(soldCompFlagged(undefined, 1000)).toBe(false);
    expect(soldCompFlagged(1000, null)).toBe(false);
    expect(soldCompFlagged(1000, undefined)).toBe(false);
    expect(soldCompFlagged(1000, 0)).toBe(false);
  });

  it("keeps bounds in sync with the SQL definition", () => {
    expect(SOLD_COMP_RATIO_MIN).toBe(0.25);
    expect(SOLD_COMP_RATIO_MAX).toBe(4.0);
  });
});

// Mirrors admin_sold_comp_outliers' per-finish baseline (migration
// 20260718000000): a comp is judged against its own finish's market price.
describe("soldCompFlaggedForFinish", () => {
  // The 2026-07-08 audit's false positive: $369.99 RH comp on a card whose
  // RH market is $534 but whose Normal (card-level) price is $25.
  const card = {
    tcgplayer_prices_by_finish: {
      Normal: { market_cents: 2500 },
      "Reverse Holofoil": { market_cents: 53400 },
    },
    tcgplayer_price_cents: 2500,
  };

  it("judges a comp against its own finish's market price", () => {
    expect(soldCompFlaggedForFinish(36999, "Reverse Holo", card)).toBe(false); // 0.69x of RH
    expect(soldCompFlaggedForFinish(36999, "Normal", card)).toBe(true); // 14.8x of Normal
  });

  it("catches comps cheap against their finish but plausible vs card-level", () => {
    // The audit's hidden real outlier: $2.85 RH comp passing because the
    // Normal price was cheap.
    expect(soldCompFlaggedForFinish(285, "Reverse Holo", card)).toBe(true); // 0.005x of RH
    expect(soldCompFlaggedForFinish(285, "Normal", { tcgplayer_price_cents: 285 })).toBe(false);
  });

  it("falls back to card-level when the finish has no market price", () => {
    expect(soldCompFlaggedForFinish(10001, "Holo", card)).toBe(true); // 4.0x+ vs 2500 card-level
    expect(soldCompFlaggedForFinish(2500, "Holo", card)).toBe(false);
  });

  it("never flags without a comp, card, or usable baseline", () => {
    expect(soldCompFlaggedForFinish(null, "Normal", card)).toBe(false);
    expect(soldCompFlaggedForFinish(1000, "Normal", null)).toBe(false);
    expect(soldCompFlaggedForFinish(1000, "Normal", {})).toBe(false);
    expect(soldCompFlaggedForFinish(1000, null, card)).toBe(false); // no finish → card-level 2500, 0.4x ok
  });
});

// Well-sampled real-sold carve-out (item #3, 2026-08-21): a heavily-sampled PPT
// / observed comp modestly over the band is a genuine sold price (TCG lagging),
// not an outlier, and renders undimmed. Display-only — the write guard and the
// SQL outlier view are unchanged.
describe("soldCompRealSoldTrusted / high-sample carve-out", () => {
  // Eevee-173: Holo TCG market $13.14, PPT sold $59.13 on n=204 (4.5x).
  const eevee = {
    tcgplayer_prices_by_finish: { Holofoil: { market_cents: 1314 } },
    tcgplayer_price_cents: 1314,
  };

  it("keeps the constants at their measured values", () => {
    expect(SOLD_COMP_TRUST_MIN_SAMPLE).toBe(30);
    expect(SOLD_COMP_TRUST_MAX_RATIO).toBe(8.0);
  });

  it("recognizes only real-sold sources (never browse asking prices)", () => {
    expect(isRealSoldSource("pokemonpricetracker")).toBe(true);
    expect(isRealSoldSource("pokemonpricetracker_history")).toBe(true);
    expect(isRealSoldSource("observed")).toBe(true);
    expect(isRealSoldSource("finding_api")).toBe(true);
    // PriceCharting is transaction-derived (operator decision 2026-09-09) —
    // MUST agree with SQL public.is_real_sold_source() (20261050000000).
    expect(isRealSoldSource("pricecharting")).toBe(true);
    expect(isRealSoldSource("browse_estimate")).toBe(false);
    expect(isRealSoldSource("legacy")).toBe(false);
    expect(isRealSoldSource(null)).toBe(false);
  });

  it("flags only browse_estimate as an asking source (narrower than !real)", () => {
    expect(isAskingSource("browse_estimate")).toBe(true);
    // Real-sold and unknown/legacy sources are NOT asking — legacy is left
    // uncapped rather than suppressed on a guess.
    expect(isAskingSource("pokemonpricetracker")).toBe(false);
    expect(isAskingSource("observed")).toBe(false);
    expect(isAskingSource("legacy")).toBe(false);
    expect(isAskingSource(null)).toBe(false);
    expect(isAskingSource(undefined)).toBe(false);
  });

  it("words the sample count as listings for asking sources, sales otherwise", () => {
    // browse_estimate is a count of active ASKING listings, never sales.
    expect(soldSampleCountLabel("browse_estimate", 25)).toBe("25 listings");
    expect(soldSampleCountLabel("browse_estimate", 1)).toBe("1 listing");
    // Real-sold and unknown/legacy sources keep "sales".
    expect(soldSampleCountLabel("pokemonpricetracker", 14)).toBe("14 sales");
    expect(soldSampleCountLabel("observed", 1)).toBe("1 sale");
    expect(soldSampleCountLabel("finding_api", 3)).toBe("3 sales");
    expect(soldSampleCountLabel("legacy", 5)).toBe("5 sales");
    expect(soldSampleCountLabel(null, 2)).toBe("2 sales");
    // Zero is a real, sayable count (a verified-empty placeholder).
    expect(soldSampleCountLabel("browse_estimate", 0)).toBe("0 listings");
  });

  it("returns null when no count exists rather than printing '0 sales'", () => {
    // PriceCharting publishes no sale count at all; sample_size is NULL. The
    // old `?? 0` printed "0 sales" under a real price, which reads as "we found
    // no sales" — the exact fabrication this helper exists to prevent.
    expect(soldSampleCountLabel("pricecharting", null)).toBe(null);
    expect(soldSampleCountLabel("pricecharting", undefined)).toBe(null);
    expect(soldSampleCountLabel("browse_estimate", null)).toBe(null);
  });

  it("trusts a well-sampled real-sold comp in the (4x, 8x] high band", () => {
    // 5913 / 1314 = 4.5x, n=204 PPT → trusted.
    expect(soldCompRealSoldTrusted("pokemonpricetracker", 204, 5913, 1314)).toBe(true);
    // ratio exactly 4.0 is inside the band — nothing to override.
    expect(soldCompRealSoldTrusted("pokemonpricetracker", 204, 5256, 1314)).toBe(false);
  });

  it("does not trust below the sample cutoff, above 8x, or on the low side", () => {
    expect(soldCompRealSoldTrusted("pokemonpricetracker", 29, 5913, 1314)).toBe(false); // thin
    expect(soldCompRealSoldTrusted("pokemonpricetracker", 204, 12000, 1314)).toBe(false); // 9.1x > 8x
    expect(soldCompRealSoldTrusted("pokemonpricetracker", 204, 100, 1314)).toBe(false); // 0.08x low side
    expect(soldCompRealSoldTrusted("browse_estimate", 204, 5913, 1314)).toBe(false); // asking source
    expect(soldCompRealSoldTrusted("pokemonpricetracker", null, 5913, 1314)).toBe(false);
  });

  it("un-dims the flag only when trust is passed and qualifies", () => {
    // Without trust: the pure ratio flag still fires (4.5x).
    expect(soldCompFlaggedForFinish(5913, "Holo", eevee)).toBe(true);
    // With qualifying trust from a non-PPT real-sold source: undimmed.
    expect(
      soldCompFlaggedForFinish(5913, "Holo", eevee, { source: "observed", sampleSize: 204 }),
    ).toBe(false);
    // Trust that does not qualify leaves it flagged.
    expect(
      soldCompFlaggedForFinish(5913, "Holo", eevee, { source: "observed", sampleSize: 10 }),
    ).toBe(true);
    expect(
      soldCompFlaggedForFinish(5913, "Holo", eevee, { source: "browse_estimate", sampleSize: 204 }),
    ).toBe(true);
    // A gross value (>8x) stays flagged even well-sampled.
    expect(
      soldCompFlaggedForFinish(12000, "Holo", eevee, { source: "observed", sampleSize: 204 }),
    ).toBe(true);
  });

  it("no longer un-dims a well-sampled PPT comp on a cheap card (2026-09-28)", () => {
    // Eevee-173 itself: PPT at 4.5x a $13.14 market on n=204 — the case the
    // carve-out was written for. The cheap-inflated rule runs first, so it
    // reads "under review" again (DATA_AUDIT_FIX_PLAN.md PR 2 operator call).
    expect(
      soldCompFlaggedForFinish(5913, "Holo", eevee, { source: "pokemonpricetracker", sampleSize: 204 }),
    ).toBe(true);
    // The carve-out still applies to PPT on a card at or above $50.
    const pricey = { tcgplayer_prices_by_finish: { Holofoil: { market_cents: 5000 } } };
    expect(
      soldCompFlaggedForFinish(22500, "Holo", pricey, { source: "pokemonpricetracker", sampleSize: 204 }),
    ).toBe(false);
  });
});

describe("pptCheapInflated / cheap-card PPT rule", () => {
  it("keeps the constants at the operator's values", () => {
    expect(PPT_CHEAP_LINE_CENTS).toBe(5000);
    expect(PPT_CHEAP_MAX_RATIO).toBe(2);
  });

  it("fires for a PPT comp over 2x a sub-$50 baseline", () => {
    expect(pptCheapInflated("pokemonpricetracker", 2001, 1000)).toBe(true);
    expect(pptCheapInflated("pokemonpricetracker", 20000, 4999)).toBe(true);
    expect(pptCheapInflated("pokemonpricetracker_history", 5000, 1000)).toBe(true);
  });

  it("is strict at both edges: exactly 2.0x and exactly $50 do not fire", () => {
    expect(pptCheapInflated("pokemonpricetracker", 2000, 1000)).toBe(false);
    expect(pptCheapInflated("pokemonpricetracker", 20000, 5000)).toBe(false);
  });

  it("makes no judgment without a positive baseline or a comp", () => {
    expect(pptCheapInflated("pokemonpricetracker", 5000, null)).toBe(false);
    expect(pptCheapInflated("pokemonpricetracker", 5000, undefined)).toBe(false);
    expect(pptCheapInflated("pokemonpricetracker", 5000, 0)).toBe(false);
    expect(pptCheapInflated("pokemonpricetracker", 5000, -100)).toBe(false);
    expect(pptCheapInflated("pokemonpricetracker", null, 1000)).toBe(false);
    expect(pptCheapInflated("pokemonpricetracker", Number.NaN, 1000)).toBe(false);
  });

  it("applies only to PokemonPriceTracker sources", () => {
    for (const source of ["observed", "pricecharting", "browse_estimate", "finding_api", "legacy", null]) {
      expect(pptCheapInflated(source, 5000, 1000)).toBe(false);
    }
  });

  it("caps asking comps always and PPT comps only when cheap-inflated", () => {
    expect(soldCompCappedAtTcg("browse_estimate", 1000, 5000)).toBe(true);
    expect(soldCompCappedAtTcg("pokemonpricetracker", 2500, 1000)).toBe(true);
    expect(soldCompCappedAtTcg("pokemonpricetracker", 2000, 1000)).toBe(false);
    expect(soldCompCappedAtTcg("pokemonpricetracker", 15000, 6000)).toBe(false);
    expect(soldCompCappedAtTcg("observed", 5000, 1000)).toBe(false);
  });

  it("flags a cheap-inflated PPT comp at ANY sample size, inside the SQL ratio band", () => {
    const cheap = { tcgplayer_prices_by_finish: { Normal: { market_cents: 1000 } } };
    // 2.5x is inside sold_comp_ratio_ok()'s [0.25, 4] band — the pure mirror
    // stays unflagged; the display flag diverges on purpose.
    expect(soldCompFlagged(2500, 1000)).toBe(false);
    for (const sampleSize of [1, 5, 30, 204, null]) {
      expect(
        soldCompFlaggedForFinish(2500, "Normal", cheap, { source: "pokemonpricetracker", sampleSize }),
      ).toBe(true);
    }
    // The same value from another source reads normally.
    expect(
      soldCompFlaggedForFinish(2500, "Normal", cheap, { source: "observed", sampleSize: 5 }),
    ).toBe(false);
    // Without source/sample trust there is nothing to apply the rule to.
    expect(soldCompFlaggedForFinish(2500, "Normal", cheap)).toBe(false);
  });

  it("returns a specific reason for the trust meter", () => {
    expect(soldCompFlagReason(2500, 1000, { source: "pokemonpricetracker", sampleSize: 40 })).toMatch(
      /graded or pricier-printing/,
    );
    expect(soldCompFlagReason(50000, 1000, { source: "observed", sampleSize: 3 })).toBe(
      "outside plausible range vs TCGplayer",
    );
    expect(soldCompFlagReason(1500, 1000, { source: "pokemonpricetracker", sampleSize: 40 })).toBe(null);
  });
});

describe("soldSourceTooltip", () => {
  it("includes a numeric confidence score only for observed comps", () => {
    expect(soldSourceTooltip("observed", 0.92, 14)).toBe(
      "Sales confirmed via eBay quantity deltas Confidence score: 92%. Based on 14 sales.",
    );
    // Confidence no longer splits the label: qty_delta is the only observed
    // method since 20260928000000, so every observed row is a confirmed sale.
    expect(soldSourceTooltip("observed", 0.98, 5)).toBe(
      "Sales confirmed via eBay quantity deltas Confidence score: 98%. Based on 5 sales.",
    );
  });

  it("omits the confidence line for sources with no per-row score", () => {
    expect(soldSourceTooltip("pokemonpricetracker", null, 152)).toBe(
      "Ungraded eBay sold average from PokemonPriceTracker — a third-party aggregator, not eBay data we pulled ourselves Based on 152 sales.",
    );
  });

  it("omits the sample line when sample size is missing or zero", () => {
    expect(soldSourceTooltip("browse_estimate", null, null)).toBe(
      "Median ASKING price of active eBay listings — not sold data",
    );
    expect(soldSourceTooltip("browse_estimate", null, 0)).toBe(
      "Median ASKING price of active eBay listings — not sold data",
    );
  });

  it("singularizes a sample size of exactly 1", () => {
    expect(soldSourceTooltip("pokemonpricetracker", null, 1)).toBe(
      "Ungraded eBay sold average from PokemonPriceTracker — a third-party aggregator, not eBay data we pulled ourselves Based on 1 sale.",
    );
  });

  it("falls back to the legacy description for a null source", () => {
    expect(soldSourceTooltip(null, null, 10)).toBe(
      "Source unknown — data written before source tracking was added (Jun 2026) Based on 10 sales.",
    );
  });
});

describe("soldTrustAssessment", () => {
  const FRESH = new Date().toISOString();
  const STALE = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const base = { sampleSize: 10, updatedAt: FRESH, flagged: false };

  it("gives real eBay sold history the high tier", () => {
    for (const source of ["finding_api", "marketplace_insights"]) {
      const a = soldTrustAssessment({ ...base, source, confidence: null });
      expect(a.tier).toBe("high");
      expect(a.reasons).toEqual(["real eBay sold history"]);
    }
  });

  it("rates observed high regardless of confidence — qty_delta is the only method", () => {
    // The disappearance leg (0.5-0.9 confidence) was removed in 20260928000000
    // after its precision measured under 1%; a DB check constraint now rejects
    // any method but qty_delta, whose confidence is 0.98-1.0 by construction.
    // Low/absent scores can only be legacy rows, and they are not inferences.
    expect(soldTrustAssessment({ ...base, source: "observed", confidence: 1.0 }).tier).toBe("high");
    expect(soldTrustAssessment({ ...base, source: "observed", confidence: 0.98 }).tier).toBe("high");
    expect(soldTrustAssessment({ ...base, source: "observed", confidence: null }).tier).toBe("high");
  });

  it("caps third-party and asking-price sources", () => {
    expect(soldTrustAssessment({ ...base, source: "pokemonpricetracker", confidence: null }).tier).toBe("medium");
    expect(soldTrustAssessment({ ...base, source: "pokemonpricetracker_history", confidence: null }).tier).toBe("medium");
    expect(soldTrustAssessment({ ...base, source: "browse_estimate", confidence: null }).tier).toBe("low");
    expect(soldTrustAssessment({ ...base, source: null, confidence: null }).tier).toBe("low");
    expect(soldTrustAssessment({ ...base, source: "legacy", confidence: null }).tier).toBe("low");
  });

  it("degrades one tier for a thin sample", () => {
    const a = soldTrustAssessment({ ...base, source: "finding_api", confidence: null, sampleSize: THIN_SAMPLE_MIN - 1 });
    expect(a.tier).toBe("medium");
    expect(a.reasons).toContain("only 2 sales");
    const single = soldTrustAssessment({ ...base, source: "finding_api", confidence: null, sampleSize: 1 });
    expect(single.reasons).toContain("only 1 sale");
    // Unknown/zero sample is not judged as thin — nothing to count.
    expect(soldTrustAssessment({ ...base, source: "finding_api", confidence: null, sampleSize: null }).tier).toBe("high");
    expect(soldTrustAssessment({ ...base, source: "finding_api", confidence: null, sampleSize: 0 }).tier).toBe("high");
  });

  it("degrades one tier for a stale value and stacks with thin sample", () => {
    const stale = soldTrustAssessment({ ...base, source: "finding_api", confidence: null, updatedAt: STALE });
    expect(stale.tier).toBe("medium");
    expect(stale.reasons).toContain("value over 21 days old");
    const both = soldTrustAssessment({ source: "finding_api", confidence: null, sampleSize: 1, updatedAt: STALE, flagged: false });
    expect(both.tier).toBe("low");
    // Already-low tiers can't go lower.
    expect(soldTrustAssessment({ source: "browse_estimate", confidence: null, sampleSize: 1, updatedAt: STALE, flagged: false }).tier).toBe("low");
  });

  it("always floors a plausibility-flagged value to low", () => {
    const a = soldTrustAssessment({ ...base, source: "finding_api", confidence: null, flagged: true });
    expect(a.tier).toBe("low");
    expect(a.flagged).toBe(true);
    expect(a.reasons).toContain("outside plausible range vs TCGplayer");
  });

  it("builds a labeled tooltip from the reasons", () => {
    const a = soldTrustAssessment({ ...base, source: "pokemonpricetracker", confidence: null, sampleSize: 2 });
    expect(soldTrustTooltip(a)).toBe(
      "Low confidence — third-party sold aggregate (PokemonPriceTracker) · only 2 sales",
    );
  });
});

describe("soldCompFinishBaselineCents", () => {
  const card = {
    tcgplayer_prices_by_finish: {
      Normal: { market_cents: 2500 },
      "Reverse Holofoil": { market_cents: 53400 },
    },
    tcgplayer_price_cents: 2500,
  };

  it("resolves the comp's own finish price, card-level fallback", () => {
    expect(soldCompFinishBaselineCents("Reverse Holo", card)).toBe(53400);
    expect(soldCompFinishBaselineCents("Normal", card)).toBe(2500);
    expect(soldCompFinishBaselineCents("Holo", card)).toBe(2500); // no Holofoil key → card-level
    expect(soldCompFinishBaselineCents("Normal", null)).toBe(null);
    expect(soldCompFinishBaselineCents("Normal", {})).toBe(null);
  });
});

describe("soldTrustFor", () => {
  const FRESH = new Date().toISOString();
  const card = {
    tcgplayer_prices_by_finish: { Holofoil: { market_cents: 10000 } },
    tcgplayer_price_cents: 2500,
  };
  const row = {
    source: "observed",
    source_confidence: 0.95,
    sample_size: 8,
    updated_at: FRESH,
    average_price_cents: 9000,
  };

  it("bundles the assessment with the finish-baseline receipt", () => {
    const { assessment, receipt } = soldTrustFor(row, "Holo", card);
    expect(assessment.tier).toBe("high");
    expect(assessment.flagged).toBe(false);
    expect(receipt).toEqual({
      valueCents: 9000,
      baselineCents: 10000,
      source: "observed",
      confidence: 0.95,
      sampleSize: 8,
      updatedAt: FRESH,
    });
  });

  it("flags against the same baseline soldCompFlaggedForFinish uses", () => {
    const wild = { ...row, average_price_cents: 100000 }; // 10x the Holo baseline
    const { assessment, receipt } = soldTrustFor(wild, "Holo", card);
    expect(assessment.flagged).toBe(true);
    expect(assessment.tier).toBe("low");
    expect(receipt.baselineCents).toBe(10000);
    expect(soldCompFlaggedForFinish(100000, "Holo", card)).toBe(true);
  });

  it("never flags without a baseline to judge against", () => {
    const { assessment, receipt } = soldTrustFor(row, "Holo", null);
    expect(receipt.baselineCents).toBe(null);
    expect(assessment.flagged).toBe(false);
    expect(assessment.tier).toBe("high");
  });

  it("un-dims a well-sampled real-sold comp modestly over the band", () => {
    // Eevee-173 class: PPT $59.13 over a $13.14 Holo market (4.5x) on n=204.
    const eeveeCard = {
      tcgplayer_prices_by_finish: { Holofoil: { market_cents: 1314 } },
      tcgplayer_price_cents: 1314,
    };
    const eeveeRow = {
      source: "pokemonpricetracker",
      source_confidence: null,
      sample_size: 204,
      updated_at: FRESH,
      average_price_cents: 5913,
    };
    // Carve-out demonstrated with a non-PPT real-sold source: PPT on a sub-$50
    // card is the cheap-inflated rule's (below), which the carve-out cannot undo.
    const observedRow = { ...eeveeRow, source: "observed", source_confidence: 0.98 };
    const { assessment } = soldTrustFor(observedRow, "Holo", eeveeCard);
    expect(assessment.flagged).toBe(false); // no ⚠, no "under review"
    expect(assessment.tier).toBe("high"); // observed base, not degraded by the flag
    // The same value stays flagged when the sample is thin.
    const thin = soldTrustFor({ ...observedRow, sample_size: 12 }, "Holo", eeveeCard);
    expect(thin.assessment.flagged).toBe(true);
    expect(thin.assessment.tier).toBe("low");
  });

  it("reads a cheap-inflated PPT comp as low / under review, whatever its sample", () => {
    const eeveeCard = {
      tcgplayer_prices_by_finish: { Holofoil: { market_cents: 1314 } },
      tcgplayer_price_cents: 1314,
    };
    const eeveeRow = {
      source: "pokemonpricetracker",
      source_confidence: null,
      sample_size: 204,
      updated_at: FRESH,
      average_price_cents: 5913,
    };
    const { assessment } = soldTrustFor(eeveeRow, "Holo", eeveeCard);
    expect(assessment.flagged).toBe(true);
    expect(assessment.tier).toBe("low");
    expect(assessment.reasons.join(" ")).toMatch(/graded or pricier-printing/);
    // 2.5x — inside the SQL ratio band — still flagged for PPT on a cheap card.
    const mild = soldTrustFor({ ...eeveeRow, average_price_cents: 3285 }, "Holo", eeveeCard);
    expect(mild.assessment.flagged).toBe(true);
    expect(mild.assessment.tier).toBe("low");
  });
});

describe("soldMetaDescriptionPhrase", () => {
  const fmt = (c: number) => `$${(c / 100).toFixed(2)}`;

  it("never says 'sold' for a browse_estimate — it is an asking price", () => {
    const phrase = soldMetaDescriptionPhrase("browse_estimate", 35212, 21, fmt);
    expect(phrase).toBe("eBay active listings average $352.12 (asking, not sold).");
    expect(phrase).not.toMatch(/sold average/);
  });

  it("says sold for sources that really are sold data", () => {
    expect(soldMetaDescriptionPhrase("observed", 9000, 8, fmt)).toBe(
      "eBay sold average $90.00.",
    );
    expect(soldMetaDescriptionPhrase("finding_api", 9000, 8, fmt)).toBe(
      "eBay sold average $90.00.",
    );
  });

  it("attributes the third-party aggregate rather than claiming it as ours", () => {
    expect(soldMetaDescriptionPhrase("pokemonpricetracker", 10648, 10, fmt)).toBe(
      "Ungraded sold average $106.48 (PokemonPriceTracker).",
    );
    expect(soldMetaDescriptionPhrase("pokemonpricetracker_history", 10648, 10, fmt)).toBe(
      "Ungraded sold average $106.48 (PokemonPriceTracker).",
    );
  });

  it("stays silent on an unknown or legacy source rather than guessing", () => {
    expect(soldMetaDescriptionPhrase(null, 9000, 8, fmt)).toBe(null);
    expect(soldMetaDescriptionPhrase("legacy", 9000, 8, fmt)).toBe(null);
    expect(soldMetaDescriptionPhrase("something_new", 9000, 8, fmt)).toBe(null);
  });

  it("stays silent without a price or with a verified-empty sample", () => {
    expect(soldMetaDescriptionPhrase("observed", null, 8, fmt)).toBe(null);
    expect(soldMetaDescriptionPhrase("observed", 9000, 0, fmt)).toBe(null);
    // A NULL count is "the source publishes none", not "no sales" — a source
    // with a deliberate phrase still gets one. An unknown source stays silent
    // via the default arm regardless.
    expect(soldMetaDescriptionPhrase("legacy", 9000, null, fmt)).toBe(null);
  });

  it("names PriceCharting and never implies a sale count it does not publish", () => {
    const phrase = soldMetaDescriptionPhrase("pricecharting", 136825, null, fmt);
    expect(phrase).toBe("Ungraded sold average $1368.25 via PriceCharting.");
    expect(phrase).not.toContain("sale count");
    expect(phrase).not.toMatch(/\d+ sales?/);
  });

  it("covers every source the badge map knows, so a new one cannot slip out untranslated", () => {
    // Any source that renders a badge must have a deliberate phrase decision —
    // either a sentence or an explicit null. The default arm makes new sources
    // silent by default, which is the safe direction.
    for (const source of ["browse_estimate", "observed", "pokemonpricetracker", "pricecharting"]) {
      expect(soldMetaDescriptionPhrase(source, 1000, 5, fmt)).toBeTypeOf("string");
    }
  });
});

describe("PriceCharting source (2026-09-09)", () => {
  it("gets its own named badge — never folded into 'eBay sold' or 'Est.'", () => {
    const meta = soldSourceMeta("pricecharting", null);
    expect(meta?.label).toBe("PriceCharting");
    // Transaction-derived, so it styles as sold rather than as an estimate.
    expect(meta?.variant).toBe("sold");
    expect(meta?.title).toContain("PriceCharting");
  });

  it("rates as a third-party sold aggregate and says the count is unpublished", () => {
    const a = soldTrustAssessment({
      source: "pricecharting",
      confidence: 0.75,
      sampleSize: null,
      updatedAt: new Date().toISOString(),
      flagged: false,
    });
    expect(a.tier).toBe("medium");
    expect(a.reasons.join(" ")).toContain("PriceCharting");
    // A NULL count must not trip the thin-sample degrade — there is no sample
    // to call thin, and "0 sales" is not what NULL means.
    expect(a.reasons.join(" ")).not.toContain("only 0");
  });

  it("omits the sample sentence from the tooltip when no count is published", () => {
    const tip = soldSourceTooltip("pricecharting", 0.75, null);
    expect(tip).toContain("PriceCharting");
    expect(tip).not.toContain("Based on");
  });
});
