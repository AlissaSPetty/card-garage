import { describe, expect, it } from "vitest";
import {
  collectionCsvRows,
  exportRowCapForTier,
  serializeCollectionCsv,
} from "./collectionCsv";
import { parseSinglesCsvRows } from "../csvImport/parseCollectionCsv";
import type { PortfolioLine } from "../usePortfolioValuation";

function line(over: Partial<PortfolioLine> = {}): PortfolioLine {
  return {
    cardId: "card-1",
    cardType: "Holo",
    quantity: 2,
    name: "Charizard",
    imageUrl: null,
    cardNumber: "004/102",
    cardSet: "Base Set",
    series: "Base",
    rarity: "Holo Rare",
    isSealed: false,
    deltaCents: null,
    soldTrust: null,
    tcgUnitCents: 12000,
    soldUnitCents: 15000,
    unitValueCents: 15000,
    lineTotalCents: 30000,
    soldMissing: false,
    costBasisUnitCents: 9000,
    costBasisTotalCents: 18000,
    unrealizedPnlCents: 12000,
    costBasisEstimated: false,
    ...over,
  };
}

describe("collectionCsvRows", () => {
  it("emits bare decimal dollars, not currency-symbol strings", () => {
    const [row] = collectionCsvRows([line()]);
    expect(row.unit_value).toBe("150.00");
    expect(row.tcgplayer_market).toBe("120.00");
    expect(row.price_paid).toBe("90.00");
    expect(row.unrealized_pnl).toBe("120.00");
  });

  it("leaves unpriced fields empty rather than writing 0.00", () => {
    const [row] = collectionCsvRows([
      line({ costBasisUnitCents: null, unrealizedPnlCents: null, soldUnitCents: null }),
    ]);
    expect(row.price_paid).toBe("");
    expect(row.unrealized_pnl).toBe("");
    expect(row.ebay_sold_avg).toBe("");
  });

  it("omits finish on graded lines, where card_type is only a placeholder", () => {
    const [row] = collectionCsvRows([
      line({ cardType: "Normal", gradingCompany: "PSA", grade: "10", valueBasis: "graded" }),
    ]);
    expect(row.finish).toBe("");
    expect(row.grading_company).toBe("PSA");
    expect(row.grade).toBe("10");
    expect(row.value_basis).toBe("graded");
  });

  it("omits finish on sealed lines", () => {
    expect(collectionCsvRows([line({ isSealed: true })])[0].finish).toBe("");
  });

  it("labels a TCG-only valuation distinctly from a blended one", () => {
    expect(collectionCsvRows([line({ soldMissing: true })])[0].value_basis).toBe("tcgplayer_only");
    expect(collectionCsvRows([line()])[0].value_basis).toBe("blended");
  });
});

describe("serializeCollectionCsv", () => {
  it("starts with a UTF-8 BOM so Excel renders accented names correctly", () => {
    const { csv } = serializeCollectionCsv([line()]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });

  it("applies the tier row cap and reports what it dropped", () => {
    const lines = Array.from({ length: 5 }, (_, i) => line({ cardId: `c${i}` }));
    const { rowCount, omittedCount, csv } = serializeCollectionCsv(lines, { cap: 3 });
    expect(rowCount).toBe(3);
    expect(omittedCount).toBe(2);
    expect(csv).toContain("# 2 row(s) omitted");
  });

  it("writes every row when the cap is unlimited (Shop tier)", () => {
    const lines = Array.from({ length: 50 }, (_, i) => line({ cardId: `c${i}` }));
    const { rowCount, omittedCount } = serializeCollectionCsv(lines, {
      cap: exportRowCapForTier("shop"),
    });
    expect(rowCount).toBe(50);
    expect(omittedCount).toBe(0);
  });

  it("caps Pro tiers at 500 and blocks free entirely", () => {
    expect(exportRowCapForTier("seller_pro")).toBe(500);
    expect(exportRowCapForTier("collector_pro")).toBe(500);
    expect(exportRowCapForTier("free")).toBe(0);
  });

  it("quotes fields containing commas so the row count survives", () => {
    const { csv } = serializeCollectionCsv([line({ name: "Charizard, Shining" })]);
    expect(csv).toContain('"Charizard, Shining"');
  });

  it("round-trips back through the POST-12 importer, footer comments and all", () => {
    const { csv } = serializeCollectionCsv([line()], { generatedAt: "2026-07-25" });
    const parsed = parseSinglesCsvRows(csv.replace(/^﻿/, ""));
    const usable = parsed.filter((r) => !r.error);
    expect(usable).toHaveLength(1);
    expect(usable[0]).toMatchObject({
      name: "Charizard",
      set: "Base Set",
      cardNumber: "004/102",
      finish: "Holo",
      quantity: 2,
      priceCents: 9000,
    });
    // The `#` attribution lines must not parse as importable cards.
    expect(parsed.filter((r) => r.name.startsWith("#")).every((r) => r.error != null)).toBe(true);
  });
});
