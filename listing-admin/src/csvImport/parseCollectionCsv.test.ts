import { describe, expect, it } from "vitest";
import {
  parseSealedCsvRows,
  parseSinglesCsvRows,
  sealedCsvTemplate,
  singlesCsvTemplate,
} from "./parseCollectionCsv";

describe("parseSinglesCsvRows", () => {
  it("parses a well-formed row", () => {
    const csv = "name,set,card_number,finish,quantity,price_paid,date_acquired\nCharizard,Base Set,4,Holo,2,199.99,2026-01-05\n";
    const rows = parseSinglesCsvRows(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      rowIndex: 1,
      name: "Charizard",
      set: "Base Set",
      cardNumber: "4",
      finish: "Holo",
      quantity: 2,
      priceCents: 19999,
      acquiredAt: "2026-01-05",
      error: null,
    });
  });

  it("defaults quantity to 1 and price/date to blank/today when omitted", () => {
    const csv = "name,set,card_number,finish\nPikachu,Base Set,58,Normal\n";
    const rows = parseSinglesCsvRows(csv);
    expect(rows[0].quantity).toBe(1);
    expect(rows[0].priceCents).toBeNull();
    expect(rows[0].error).toBeNull();
    expect(rows[0].acquiredAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("normalizes finish aliases case-insensitively", () => {
    const csv = "name,set,card_number,finish\nA,S,1,holofoil\nB,S,2,REVERSE HOLOFOIL\nC,S,3,normal\n";
    const rows = parseSinglesCsvRows(csv);
    expect(rows.map((r) => r.finish)).toEqual(["Holo", "Reverse Holo", "Normal"]);
  });

  it("flags missing required fields", () => {
    const csv = "name,set,card_number,finish\n,Base Set,4,Holo\nPikachu,,58,Normal\nRaichu,Base Set,,Normal\nNidoran,Base Set,11,Fake\n";
    const rows = parseSinglesCsvRows(csv);
    expect(rows[0].error).toBe("Missing name.");
    expect(rows[1].error).toBe("Missing set.");
    expect(rows[2].error).toBe("Missing card_number.");
    expect(rows[3].error).toMatch(/Unrecognized finish/);
  });

  it("flags an invalid price_paid without failing the whole row on quantity", () => {
    const csv = "name,set,card_number,finish,quantity,price_paid\nA,S,1,Normal,3,not-a-price\n";
    const rows = parseSinglesCsvRows(csv);
    expect(rows[0].priceCents).toBe("invalid");
    expect(rows[0].error).toBe("Invalid price_paid.");
  });

  it("accepts a leading $ in price_paid", () => {
    const csv = "name,set,card_number,finish,price_paid\nA,S,1,Normal,$12.50\n";
    const rows = parseSinglesCsvRows(csv);
    expect(rows[0].priceCents).toBe(1250);
    expect(rows[0].error).toBeNull();
  });

  it("strips thousands separators instead of silently truncating the price", () => {
    const csv = "name,set,card_number,finish,price_paid\nA,S,1,Normal,\"$1,234.56\"\n";
    const rows = parseSinglesCsvRows(csv);
    expect(rows[0].priceCents).toBe(123456);
    expect(rows[0].error).toBeNull();
  });

  it("accepts a zero price_paid", () => {
    const csv = "name,set,card_number,finish,price_paid\nA,S,1,Normal,0\n";
    const rows = parseSinglesCsvRows(csv);
    expect(rows[0].priceCents).toBe(0);
    expect(rows[0].error).toBeNull();
  });

  it("rejects a fractional quantity instead of truncating it", () => {
    const csv = "name,set,card_number,finish,quantity\nA,S,1,Normal,3.7\n";
    const rows = parseSinglesCsvRows(csv);
    expect(rows[0].quantity).toBeNull();
    expect(rows[0].error).toBe("Invalid quantity.");
  });

  it("tolerates spaced/mixed-case headers", () => {
    const csv = "Name,Set,Card Number,Finish\nCharmander,Base Set,46,Normal\n";
    const rows = parseSinglesCsvRows(csv);
    expect(rows[0]).toMatchObject({ name: "Charmander", set: "Base Set", cardNumber: "46", finish: "Normal" });
  });
});

describe("parseSealedCsvRows", () => {
  it("parses a well-formed sealed row", () => {
    const csv = "name,quantity,price_paid,date_acquired\nBase Set Booster Box,1,4500,2026-02-01\n";
    const rows = parseSealedCsvRows(csv);
    expect(rows[0]).toMatchObject({
      name: "Base Set Booster Box",
      quantity: 1,
      priceCents: 450000,
      acquiredAt: "2026-02-01",
      error: null,
    });
  });

  it("flags a missing name and an invalid quantity", () => {
    const csv = "name,quantity\n,1\nBooster Box,0\n";
    const rows = parseSealedCsvRows(csv);
    expect(rows[0].error).toBe("Missing name.");
    expect(rows[1].error).toBe("Invalid quantity.");
  });
});

describe("CSV templates", () => {
  it("produces a header-only singles template that round-trips through the parser", () => {
    const template = singlesCsvTemplate();
    expect(template.trim()).toBe("name,set,card_number,finish,quantity,price_paid,date_acquired");
    expect(parseSinglesCsvRows(template)).toHaveLength(0);
  });

  it("produces a header-only sealed template that round-trips through the parser", () => {
    const template = sealedCsvTemplate();
    expect(template.trim()).toBe("name,quantity,price_paid,date_acquired");
    expect(parseSealedCsvRows(template)).toHaveLength(0);
  });
});
