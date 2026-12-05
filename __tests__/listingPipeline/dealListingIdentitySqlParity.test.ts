/**
 * One-fixture guarantee for the deal view's INTERIM catalog rule
 * (20261108000000): the regex and set-list literals in the migration must be
 * byte-identical to what deal_listing_identity.ts generates, and the SQL must
 * apply them the way interimCatalogIsVariant() does (regex on the catalog name
 * only; set membership on the trimmed card_set).
 */
import { readFileSync } from "fs";
import { join } from "path";
import {
  INTERIM_VARIANT_SETS,
  interimCatalogIsVariant,
  variantQualifierPgRegex,
} from "../../supabase/functions/_shared/listing/deal_listing_identity";

const SQL = readFileSync(
  join(__dirname, "../../supabase/migrations/20261108000000_deal_listing_identity.sql"),
  "utf8",
);

/**
 * The interim conjunct, anchored on its full code shape (`and not (` followed
 * by `r.listing_title is null` on the next line) inside the view body — never
 * on prose that merely quotes the predicate. Exactly one such occurrence.
 */
function interimBlock(): string {
  const viewStart = SQL.indexOf("create or replace view public.market_deal_finder");
  expect(viewStart).toBeGreaterThan(-1);
  const anchor = /\n {2}and not \(\n {4}r\.listing_title is null\n/g;
  const hits = [...SQL.matchAll(anchor)];
  expect(hits).toHaveLength(1);
  const start = hits[0].index!;
  expect(start).toBeGreaterThan(viewStart);
  const end = SQL.indexOf("\n  );", start);
  expect(end).toBeGreaterThan(start);
  return SQL.slice(start, end);
}

const sqlStringLiteral = (s: string) => `'${s.replace(/'/g, "''")}'`;

describe("20261108000000 interim rule ↔ deal_listing_identity.ts", () => {
  it("embeds variantQualifierPgRegex() verbatim, applied to the catalog name only", () => {
    const block = interimBlock();
    expect(block).toContain(`coalesce(pci.name, '') ~* ${sqlStringLiteral(variantQualifierPgRegex())}`);
    // Exactly one regex literal in the conjunct, and never against name || set.
    expect(block.match(/~\*/g)).toHaveLength(1);
    expect(block).not.toMatch(/pci\.name[^~]*\|\|[^~]*pci\.card_set[^~]*~\*/);
  });

  it("embeds INTERIM_VARIANT_SETS verbatim as the set array", () => {
    const literal = `array[${INTERIM_VARIANT_SETS.map(sqlStringLiteral).join(", ")}]::text[]`;
    expect(interimBlock()).toContain(`btrim(coalesce(pci.card_set, '')) = any (${literal})`);
  });

  it("uses no JS-only regex syntax (\\b, lookaround) in the Postgres literal", () => {
    expect(variantQualifierPgRegex()).not.toMatch(/\\b|\(\?/);
  });

  it("also excludes non-null listing_mismatch_reason", () => {
    expect(SQL).toMatch(/\n\s+and r\.listing_mismatch_reason is null\n/);
  });

  it("interimCatalogIsVariant mirrors the SQL: name qualifier or Jumbo set; set words alone never count", () => {
    expect(interimCatalogIsVariant("Charizard ex - 125/197", "Jumbo Cards")).toBe(true);
    expect(interimCatalogIsVariant("Machamp - XY13 (Prerelease) [Staff]", "XY Promos")).toBe(true);
    expect(interimCatalogIsVariant("Bronzong (Master Ball Pattern)", "SV: Prismatic Evolutions")).toBe(true);
    // Set-only signals the interim must NOT use (Step 1: 0.78 precision).
    expect(interimCatalogIsVariant("Musharna - 2013 (Ian Whiton)", "World Championship Decks")).toBe(false);
    expect(interimCatalogIsVariant("Rillaboom - 014/072", "Prize Pack Series Cards")).toBe(false);
    expect(interimCatalogIsVariant("Alakazam", "Base Set (Shadowless)")).toBe(false);
    // The trainer card "Master Ball" is not a Master Ball Pattern variant.
    expect(interimCatalogIsVariant("Master Ball", "Gym Challenge")).toBe(false);
  });
});
