/**
 * sold-listing-identity plan G1 — the Browse sold-fallback estimate is taken
 * over identity-passing listings only.
 *
 *   - decideBrowseEstimate()        (browse_identity_estimate.ts) — outcome table.
 *   - isIdentityInsufficientResult() + soldEmptyDormancy() — the
 *     not-a-verified-empty bookkeeping in processSoldFinish.
 *
 * Fixture: 113 real browse_estimate re-searches (2026-12-06 live sample) with
 * the n_pass / p25_pass the sample script measured.
 */
jest.mock("../../supabase/functions/_shared/listing/supabase_admin.ts", () => ({
  serviceClient: () => {
    throw new Error("serviceClient must not be called");
  },
}));
jest.mock("../../supabase/functions/_shared/listing/ebay_env.ts", () => ({
  ebayApiOrigin: () => "https://api.ebay.com",
  ebayOAuthTokenUrl: () => "https://api.ebay.com/identity/v1/oauth2/token",
  ebayUseSandbox: () => false,
}));

import { readFileSync } from "fs";
import { join } from "path";
import {
  BROWSE_IDENTITY_INSUFFICIENT_REASON,
  decideBrowseEstimate,
  judgeBrowseListingsForEstimate,
  type BrowseEstimateIdentity,
} from "../../supabase/functions/_shared/listing/browse_identity_estimate";
import {
  isIdentityInsufficientResult,
  soldEmptyDormancy,
} from "../../supabase/functions/_shared/listing/market_sold_comps_ingest_card";

type Row = {
  name: string;
  card_set: string;
  card_number: string | null;
  rarity: string | null;
  sealed: boolean;
  tcg_cents: number | null;
  retail_price_cents: number | null;
  n_all: number;
  n_pass: number;
  p25_pass: number | null;
  ok_pass: boolean;
  listings: { t: string; p: number }[];
};
const ROWS: Row[] = JSON.parse(
  readFileSync(join(__dirname, "../fixtures/browseEstimateIdentitySample.json"), "utf8"),
).rows;

const identity = (r: Row): BrowseEstimateIdentity => ({
  cardName: r.name,
  cardSet: r.card_set,
  cardNumber: r.card_number,
  rarity: r.rarity,
  isSealed: r.sealed,
});
const listings = (r: Row) => r.listings.map((l) => ({ title: l.t, priceCents: l.p }));
const baseline = (r: Row) => (r.sealed ? (r.tcg_cents ?? r.retail_price_cents) : r.tcg_cents);

/** The one row the step-1 rule fix intentionally changes (more passes). */
const isWaveFoil = (r: Row) => r.name === "Psychic Energy (2017 Unnumbered) (Wave Foil)";

/**
 * sealed-unit-identity: TIGHT-sealed rows the unit / accessory rules re-judge
 * (name → [new n_pass, new decision]). Every other row — singles, numberless
 * singles, code cards and untouched sealed — must still match the sample.
 */
const SEALED_UNIT_RESCORED: Record<string, [number, string]> = {
  // [Set of 2]: none of the 25 titles sells two decks → 0 pass. (In production
  // set_of_n never reaches Browse at all — plan G2.)
  "League Battle Deck [Rapid/Single Strike Urshifu VMAX] [Set of 2]": [0, "identity_insufficient"],
  "Rebel Clash Booster Pack Art Bundle [Set of 4]": [10, "accepted"],
  // 12 single boxes + 6 accessories under a 6-box case: P25 was 0.05x TCG.
  "Valentine’s Day Box Case": [6, "ratio_rejected"],
  "Celebrations Mini Tin [Galar]": [12, "accepted"],
  "Celebrations Mini Tin [Johto]": [13, "accepted"],
  'Black & White Theme Deck - "Blue Assault" [Samurott]': [7, "accepted"],
  "Journey Together Booster Box Case": [21, "accepted"],
  "First Partner Illustration Collection Case (Series 3)": [24, "accepted"],
  "Lost Origin Booster Box Case": [17, "accepted"],
  "Fusion Strike 3-Pack Blister Case": [1, "sample_too_small"],
  // The 3 acrylic protectors that failed as `fake` now fail as `accessory`
  // (acrylicProtectorAlone), plus 3 more wrong units. P25 49594 → 49999.
  "151 Mini Tin Display": [18, "accepted"],
};
const unchanged = (r: Row) => !isWaveFoil(r) && !(r.name in SEALED_UNIT_RESCORED);

describe("judgeBrowseListingsForEstimate reproduces the live sample", () => {
  it("n_all / n_pass match the measured sample (bar the Wave Foil fix)", () => {
    expect(ROWS.length).toBe(113);
    for (const r of ROWS.filter(unchanged)) {
      const j = judgeBrowseListingsForEstimate(listings(r), identity(r));
      expect([r.name, j.nAll, j.nPass]).toEqual([r.name, r.n_all, r.n_pass]);
    }
    const wf = ROWS.find(isWaveFoil)!;
    const j = judgeBrowseListingsForEstimate(listings(wf), identity(wf));
    expect(j.nPass).toBeGreaterThan(wf.n_pass);
  });

  it("histogram counts every failing listing once", () => {
    for (const r of ROWS) {
      const j = judgeBrowseListingsForEstimate(listings(r), identity(r));
      const failing = Object.values(j.reasonCounts).reduce((a, b) => a + b, 0);
      expect(failing + j.nPass).toBe(j.nAll);
    }
  });
});

describe("sealed-unit-identity re-judged rows", () => {
  it.each(Object.entries(SEALED_UNIT_RESCORED))("%s", (name, [nPass, kind]) => {
    const r = ROWS.find((x) => x.name === name)!;
    expect(r.sealed && !(r.rarity ?? "").trim()).toBe(true);
    const j = judgeBrowseListingsForEstimate(listings(r), identity(r));
    expect(j.nPass).toBe(nPass);
    expect(j.nPass).toBeLessThanOrEqual(r.n_pass);
    expect(decideBrowseEstimate(listings(r), identity(r), baseline(r)).kind).toBe(kind);
  });
});

describe("decideBrowseEstimate outcome table", () => {
  it("matches the sample: small / identity_insufficient / ratio / accepted, P25 over passing only", () => {
    const counts: Record<string, number> = {};
    for (const r of ROWS.filter(unchanged)) {
      const d = decideBrowseEstimate(listings(r), identity(r), baseline(r));
      counts[d.kind] = (counts[d.kind] ?? 0) + 1;
      const expected = r.n_all < 5
        ? "sample_too_small"
        : r.n_pass < 5
        ? "identity_insufficient"
        : r.ok_pass
        ? "accepted"
        : "ratio_rejected";
      expect([r.name, d.kind]).toEqual([r.name, expected]);
      if (d.kind === "accepted") {
        expect(d.estimateCents).toBe(r.p25_pass);
        expect(d.judgement.nPass).toBe(r.n_pass);
        const passing = d.judgement.passingPricesSorted;
        expect(d.minCents).toBe(passing[0]);
        expect(d.maxCents).toBe(passing[passing.length - 1]);
      }
    }
    expect(counts.identity_insufficient).toBeGreaterThan(0);
    expect(counts.accepted).toBeGreaterThan(0);
  });

  it("a played/lot cheap tail no longer drags the P25 down", () => {
    const id: BrowseEstimateIdentity = {
      cardName: "Charizard ex",
      cardSet: "SV03: Obsidian Flames",
      cardNumber: "125/197",
      isSealed: false,
    };
    const good = [1000, 1100, 1200, 1300, 1400].map((p) => ({
      title: "Charizard ex 125/197 Obsidian Flames NM",
      priceCents: p,
    }));
    const bad = [
      { title: "Charizard ex 125/197 Obsidian Flames DMG", priceCents: 100 },
      { title: "Charizard ex 125/197 Obsidian Flames HP", priceCents: 150 },
      { title: "Pokemon lot 50 cards Charizard ex 125/197", priceCents: 200 },
    ];
    const d = decideBrowseEstimate([...bad, ...good], id, 1200);
    expect(d.kind).toBe("accepted");
    if (d.kind !== "accepted") return;
    expect(d.estimateCents).toBe(1100);
    expect(d.minCents).toBe(1000);
    expect(d.judgement.nAll).toBe(8);
    expect(d.judgement.nPass).toBe(5);
    expect(d.judgement.reasonCounts).toEqual({ played: 2, lot: 1 });
  });

  it("enough listings but < 5 pass → identity_insufficient (never an unfiltered fallback)", () => {
    const id: BrowseEstimateIdentity = {
      cardName: "Pikachu",
      cardSet: "Base Set",
      cardNumber: "58/102",
      isSealed: false,
    };
    const ls = [
      ...Array.from({ length: 6 }, () => ({ title: "PSA 9 Pikachu 58/102 Base Set", priceCents: 9000 })),
      ...Array.from({ length: 4 }, () => ({ title: "Pikachu 58/102 Base Set NM", priceCents: 500 })),
    ];
    const d = decideBrowseEstimate(ls, id, 500);
    expect(d.kind).toBe("identity_insufficient");
    if (d.kind !== "identity_insufficient") return;
    expect(d.judgement.reasonCounts).toEqual({ graded: 6 });
    expect(d.judgement.nPass).toBe(4);
  });

  it("< 5 listings at all stays sample_too_small whatever the titles", () => {
    const d = decideBrowseEstimate(
      [{ title: "x DMG", priceCents: 100 }, { title: "y", priceCents: 200 }],
      { cardName: "y", cardSet: "s", cardNumber: "1/2", isSealed: false },
      150,
    );
    expect(d).toEqual({ kind: "sample_too_small", nAll: 2, estimateAllCents: 125 });
    expect(decideBrowseEstimate([], { cardName: "y", cardSet: "s", cardNumber: "1", isSealed: false }, null))
      .toEqual({ kind: "no_items" });
  });
});

describe("processSoldFinish bookkeeping for identity_insufficient", () => {
  it("isIdentityInsufficientResult keys on raw.reason + sampleSize 0 only", () => {
    expect(isIdentityInsufficientResult({
      sampleSize: 0,
      raw: { reason: BROWSE_IDENTITY_INSUFFICIENT_REASON },
    })).toBe(true);
    expect(isIdentityInsufficientResult({ sampleSize: 0, raw: { reason: "browse_estimate_rejected" } }))
      .toBe(false);
    expect(isIdentityInsufficientResult({ sampleSize: 0, raw: { reason: "browse_no_items" } })).toBe(false);
    expect(isIdentityInsufficientResult({ sampleSize: 7, raw: { reason: BROWSE_IDENTITY_INSUFFICIENT_REASON } }))
      .toBe(false);
    expect(isIdentityInsufficientResult({ sampleSize: 0, raw: undefined })).toBe(false);
  });

  it("soldEmptyDormancy: identity_insufficient keeps the streak and never parks dormant", () => {
    expect(soldEmptyDormancy(2, { launchWeek: false, isHighValue: false, identityInsufficient: true }))
      .toEqual({ streak: 2, dormant: false });
    expect(soldEmptyDormancy(null, { launchWeek: false, isHighValue: false, identityInsufficient: true }))
      .toEqual({ streak: 0, dormant: false });
    // A real verified empty still counts and parks at 3.
    expect(soldEmptyDormancy(2, { launchWeek: false, isHighValue: false, identityInsufficient: false }))
      .toEqual({ streak: 3, dormant: true });
    expect(soldEmptyDormancy(2, { launchWeek: false, isHighValue: false }))
      .toEqual({ streak: 3, dormant: true });
  });
});
