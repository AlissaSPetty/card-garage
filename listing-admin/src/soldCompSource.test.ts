import { describe, expect, it } from "vitest";
import {
  isAskingSource,
  isRealSoldSource,
  soldCompCappedAtTcg,
  soldCompCorroboration,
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
  uncorroboratedDemotes,
  SOLD_COMP_RATIO_MAX,
  SOLD_COMP_RATIO_MIN,
  SOLD_COMP_TRUST_MAX_RATIO,
  SOLD_COMP_TRUST_MIN_SAMPLE,
  THIN_SAMPLE_MIN,
  soldCompAnyCondition,
  soldCompConditionGapHeadlinesTcg,
  ANY_CONDITION_MAX_RELEASE_YEAR,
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

  it("un-dims a well-sampled PPT comp too (cheap-inflated rule retired 2026-12-01)", () => {
    // Eevee-173: PPT at 4.5x a $13.14 market on n=204 — the case the carve-out
    // was written for. The cheap-inflated PPT rule that used to pre-empt it
    // was retired with PPT's raw comps (none exist), so the carve-out applies.
    expect(
      soldCompFlaggedForFinish(5913, "Holo", eevee, { source: "pokemonpricetracker", sampleSize: 204 }),
    ).toBe(false);
  });
});

describe("soldCompCappedAtTcg (asking cap only since 2026-12-01)", () => {
  it("caps asking comps whatever their value, and nothing else", () => {
    expect(soldCompCappedAtTcg("browse_estimate", 1000, 5000)).toBe(true);
    expect(soldCompCappedAtTcg("browse_estimate")).toBe(true);
    // The retired cheap-inflated PPT case no longer caps.
    expect(soldCompCappedAtTcg("pokemonpricetracker", 2500, 1000)).toBe(false);
    expect(soldCompCappedAtTcg("observed", 5000, 1000)).toBe(false);
    expect(soldCompCappedAtTcg("pricecharting", 5000, 1000)).toBe(false);
    expect(soldCompCappedAtTcg(null, 5000, 1000)).toBe(false);
  });

  it("flag reason is the ratio band only", () => {
    expect(soldCompFlagReason(2500, 1000, { source: "pokemonpricetracker", sampleSize: 40 })).toBe(null);
    expect(soldCompFlagReason(50000, 1000, { source: "observed", sampleSize: 3 })).toBe(
      "outside plausible range vs TCGplayer",
    );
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
      anyCondition: false, // observed, not PriceCharting (20261109000000)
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

  it("un-dims a well-sampled observed comp modestly over the band; uncorroborated but exempt, so it keeps its tier", () => {
    // Eevee-173 class: $59.13 over a $13.14 Holo market (4.5x) on n=204.
    const eeveeCard = {
      tcgplayer_prices_by_finish: { Holofoil: { market_cents: 1314 } },
      tcgplayer_price_cents: 1314,
    };
    const observedRow = {
      source: "observed",
      source_confidence: 0.98,
      sample_size: 204,
      updated_at: FRESH,
      average_price_cents: 5913,
    };
    const { assessment } = soldTrustFor(observedRow, "Holo", eeveeCard);
    expect(assessment.flagged).toBe(false); // carve-out: no ⚠, no "under review"
    // 4.5x disagrees with the TCG market: the reason line is shown, but an
    // observed comp is EXEMPT from the demotion (operator decision 2026-12-01,
    // PR #120), so it keeps its High tier.
    expect(assessment.tier).toBe("high");
    expect(assessment.reasons).toContain(
      "Disagrees with TCGplayer market ($13.14) — possible wrong match",
    );
    // The same value stays flagged when the sample is thin; one disagreement line, not two.
    const thin = soldTrustFor({ ...observedRow, sample_size: 12 }, "Holo", eeveeCard);
    expect(thin.assessment.flagged).toBe(true);
    expect(thin.assessment.tier).toBe("low");
    expect(thin.assessment.reasons.filter((r) => /TCGplayer/.test(r))).toHaveLength(1);
  });
});

describe("soldTrustFor — TCG corroboration", () => {
  const FRESH = new Date().toISOString();
  const card = {
    tcgplayer_prices_by_finish: {
      Normal: { market_cents: 1000, low_cents: 800, high_cents: 3000 },
      Holofoil: { market_cents: 60000, high_cents: 90000 },
    },
    tcgplayer_price_cents: 1000,
  };
  const row = (cents: number, source = "pricecharting") => ({
    source,
    source_confidence: null,
    sample_size: null,
    updated_at: FRESH,
    average_price_cents: cents,
  });

  it("drops an uncorroborated comp to Low with a reason naming the market", () => {
    // 2.1x a $10 Normal market: inside the [0.25, 4] plausibility band (no ⚠)
    // but outside the corroboration band.
    const { assessment } = soldTrustFor(row(2100), "Normal", card);
    expect(assessment.flagged).toBe(false);
    expect(assessment.tier).toBe("low");
    expect(assessment.reasons).toEqual([
      "third-party sold aggregate (PriceCharting) — no sale count published",
      "Disagrees with TCGplayer market ($10.00) — possible wrong match",
    ]);
    // Exposed separately so the click receipt (touch users) can show it too.
    expect(assessment.disagreement).toBe("Disagrees with TCGplayer market ($10.00) — possible wrong match");
    // Corroborated comps carry no disagreement.
    expect(soldTrustFor(row(1000), "Normal", card).assessment.disagreement).toBeNull();
  });

  it("leaves corroborated, near and can't-tell comps at their own tier (never raised)", () => {
    expect(soldTrustFor(row(1000), "Normal", card).assessment.tier).toBe("medium"); // corroborated
    expect(soldTrustFor(row(1800), "Normal", card).assessment.tier).toBe("medium"); // near (1.8x)
    expect(soldTrustFor(row(2100), "Reverse Holo", card).assessment.tier).toBe("medium"); // no RH detail
    // Asking stays Low but gets no corroboration line when it agrees.
    const asking = soldTrustFor(row(1000, "browse_estimate"), "Normal", card).assessment;
    expect(asking.tier).toBe("low");
    expect(asking.reasons).toEqual(["asking prices, not sold data"]);
  });

  it("exempts observed: reason line kept, tier not dropped", () => {
    const obs = { ...row(2100, "observed"), source_confidence: 1, sample_size: 12 };
    const { assessment } = soldTrustFor(obs, "Normal", card);
    expect(assessment.tier).toBe("high");
    expect(assessment.reasons).toContain("Disagrees with TCGplayer market ($10.00) — possible wrong match");
    // A thin observed comp keeps exactly the tier it would have without corroboration.
    const thin = soldTrustFor({ ...obs, sample_size: 1 }, "Normal", card).assessment;
    expect(thin.tier).toBe("medium");
    // PriceCharting with the same disagreement is still demoted.
    expect(soldTrustFor(row(2100), "Normal", card).assessment.tier).toBe("low");
    expect(uncorroboratedDemotes("observed")).toBe(false);
    expect(uncorroboratedDemotes("pricecharting")).toBe(true);
    expect(uncorroboratedDemotes(null)).toBe(true);
  });

  it("judges the high end on its own finish with the wide low side", () => {
    // $600 Holo market: 0.45x is corroborated (>= 0.4) — the condition gap.
    expect(soldTrustFor(row(27000), "Holo", card).assessment.tier).toBe("medium");
    // 0.2x is uncorroborated.
    expect(soldTrustFor(row(12000), "Holo", card).assessment.tier).toBe("low");
  });

  describe("launch week (price-discovery PR 6)", () => {
    const NOW = Date.parse("2026-12-10T12:00:00Z");
    const dated = (release: string | null) => ({ ...card, set_release_date: release });

    it("a day-3 disagreement reads can't tell: no reason line, tier not dropped", () => {
      const { assessment } = soldTrustFor(row(2100), "Normal", dated("2026-12-07"), NOW);
      expect(assessment.tier).toBe("medium");
      expect(assessment.disagreement).toBeNull();
      expect(assessment.reasons).not.toContain("Disagrees with TCGplayer market ($10.00) — possible wrong match");
    });

    it("presale (day -1) and day 7 are launch week; day 8 judges again", () => {
      expect(soldTrustFor(row(2100), "Normal", dated("2026-12-11"), NOW).assessment.tier).toBe("medium");
      expect(soldTrustFor(row(2100), "Normal", dated("2026-12-03"), NOW).assessment.tier).toBe("medium");
      const day8 = soldTrustFor(row(2100), "Normal", dated("2026-12-02"), NOW).assessment;
      expect(day8.tier).toBe("low");
      expect(day8.disagreement).toBe("Disagrees with TCGplayer market ($10.00) — possible wrong match");
    });

    it("no release date is unchanged", () => {
      expect(soldTrustFor(row(2100), "Normal", dated(null), NOW).assessment.tier).toBe("low");
    });

    it("soldCompCorroboration agrees with the meter", () => {
      expect(soldCompCorroboration(2100, "Normal", dated("2026-12-07"), NOW)).toBe("cant_tell");
      expect(soldCompCorroboration(2100, "Normal", dated("2026-12-02"), NOW)).toBe("uncorroborated");
    });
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

  it("carries the condition-gap caveat the on-page panel shows (20261109000000, R1-3)", () => {
    expect(soldMetaDescriptionPhrase("pricecharting", 3000, null, fmt, { anyCondition: true })).toBe(
      "Ungraded sold average $30.00 via PriceCharting (any raw condition).",
    );
    expect(
      soldMetaDescriptionPhrase("pricecharting", 3000, null, fmt, { anyCondition: true, belowNearMint: true }),
    ).toBe("Ungraded sold average $30.00 via PriceCharting (any raw condition, below the near-mint TCGplayer price).");
    // Other sources ignore the options; no options = old wording.
    expect(soldMetaDescriptionPhrase("observed", 9000, 8, fmt, { anyCondition: true, belowNearMint: true })).toBe(
      "eBay sold average $90.00.",
    );
    expect(soldMetaDescriptionPhrase("pricecharting", 3000, null, fmt, {})).toBe(
      "Ungraded sold average $30.00 via PriceCharting.",
    );
  });

  it("composes with the display helpers the page uses", () => {
    const vintage = {
      tcgplayer_prices_by_finish: { Holofoil: { market_cents: 20000, low_cents: 9000, high_cents: 50000 } },
      set_release_date: "2007-05-23",
    };
    const opts = (comp: number) => ({
      anyCondition: soldCompAnyCondition("pricecharting", vintage),
      belowNearMint: soldCompConditionGapHeadlinesTcg(comp, "pricecharting", "Holo", vintage),
    });
    expect(soldMetaDescriptionPhrase("pricecharting", 3000, null, fmt, opts(3000))).toMatch(/below the near-mint/);
    expect(soldMetaDescriptionPhrase("pricecharting", 16000, null, fmt, opts(16000))).toBe(
      "Ungraded sold average $160.00 via PriceCharting (any raw condition).",
    );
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

describe("condition gap display helpers (20261109000000)", () => {
  const vintage = {
    tcgplayer_prices_by_finish: { Holofoil: { market_cents: 20000, low_cents: 9000, high_cents: 50000 } },
    tcgplayer_price_cents: 20000,
    set_release_date: "2007-05-23",
  };

  it("soldCompAnyCondition: PriceCharting on a set released <= 2013 only", () => {
    expect(ANY_CONDITION_MAX_RELEASE_YEAR).toBe(2013);
    expect(soldCompAnyCondition("pricecharting", vintage)).toBe(true);
    expect(soldCompAnyCondition("pricecharting", { set_release_date: "2013-12-31" })).toBe(true);
    expect(soldCompAnyCondition("pricecharting", { set_release_date: "2014-01-01" })).toBe(false);
    expect(soldCompAnyCondition("pricecharting", { set_release_date: null })).toBe(false);
    expect(soldCompAnyCondition("pricecharting", null)).toBe(false);
    expect(soldCompAnyCondition("observed", vintage)).toBe(false);
    expect(soldCompAnyCondition("browse_estimate", vintage)).toBe(false);
  });

  it("soldCompConditionGapHeadlinesTcg: low-side near / uncorroborated only", () => {
    const h = (comp: number, card = vintage as typeof vintage | Record<string, unknown>, source = "pricecharting") =>
      soldCompConditionGapHeadlinesTcg(comp, source, "Holo", card);
    expect(h(3000)).toBe(true); //   0.15x uncorroborated
    expect(h(9000)).toBe(true); //   0.45x near ($100-500 band: 0.33 <= r < 0.5)
    expect(h(10000)).toBe(false); // 0.5x corroborated (band edge inclusive)
    expect(h(16000)).toBe(false); // 0.8x corroborated
    expect(h(60000)).toBe(false); // 3x high side, uncorroborated but not a condition gap
    expect(h(3000, vintage, "browse_estimate")).toBe(false);
    expect(h(3000, { ...vintage, set_release_date: "2016-02-05" })).toBe(false);
    // cant_tell: market above its own high -> nothing trustworthy to promote.
    expect(h(3000, { ...vintage, tcgplayer_prices_by_finish: { Holofoil: { market_cents: 20000, high_cents: 15000 } } })).toBe(false);
    // No own-finish detail (vintage "Unlimited Holofoil" key) -> cant_tell -> false.
    expect(h(3000, { ...vintage, tcgplayer_prices_by_finish: { "Unlimited Holofoil": { market_cents: 20000 } } })).toBe(false);
    expect(soldCompConditionGapHeadlinesTcg(null, "pricecharting", "Holo", vintage)).toBe(false);
  });
});
