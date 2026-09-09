/**
 * PriceCharting API data exploration — trust-model decision aid.
 *
 * Queries a handful of known uncomped high-value cards against the live
 * PriceCharting API so you can see what fields come back and whether the
 * values look like real sold prices before deciding on the trust model.
 *
 * Run:
 *   PRICECHARTING_TOKEN=<your-token> npx tsx listing-pipeline/cli/explore-pricecharting.ts
 *
 * The token is the 40-char string from your PriceCharting subscription page
 * (Subscription → API/Download button). Keep it out of source control —
 * pass it via env var, never hardcode it here.
 */

const BASE = "https://www.pricecharting.com";
const TOKEN = process.env.PRICECHARTING_TOKEN;

if (!TOKEN) {
  console.error("Set PRICECHARTING_TOKEN=<your-token> before running.");
  process.exit(1);
}

// Cards from our uncomped high-value tail + one PPT-covered card for comparison.
// Format: { label, query } — query is what we'd send to /api/products?q=
const PROBES: Array<{ label: string; query: string }> = [
  // PPT-empty, vintage chase
  { label: "Shining Charizard (Neo Destiny)", query: "Shining Charizard Neo Destiny" },
  // PPT-empty, staff promo
  { label: "Dragonite National Championships Staff", query: "Dragonite National Championships Staff" },
  // PPT-empty, prerelease staff
  { label: "Raichu Prerelease Staff 27/99", query: "Raichu Prerelease Staff" },
  // PPT-empty, error card
  { label: "Charizard Black Dot Error Base Set", query: "Charizard Black Dot Error Base Set" },
  // PPT-empty, professor program promo
  { label: "Judge Professor Program", query: "Judge Professor Program" },
  // PPT-empty, Worlds promo
  { label: "Champions Festival SM78 Worlds 2017", query: "Champions Festival SM78" },
  // PPT-covered modern card (control — what a PPT card looks like on PC)
  { label: "Charizard ex 199/165 (Scarlet & Violet 151)", query: "Charizard ex 199 165 Scarlet Violet 151" },
];

type PcProduct = {
  id: string;
  "product-name": string;
  "console-name": string;
  "release-date"?: string;
  "loose-price"?: number;   // ungraded raw — the field we'd use for ungraded singles
  "graded-price"?: number;  // generic graded
  "psa-10-price"?: number;
  "psa-9-price"?: number;
  "box-only-price"?: number; // = graded 9.5 for cards per API docs
  [key: string]: unknown;
};

async function search(q: string): Promise<PcProduct[]> {
  const url = `${BASE}/api/products?t=${TOKEN}&q=${encodeURIComponent(q)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`search HTTP ${res.status} for "${q}"`);
  const json = await res.json() as { products?: PcProduct[] };
  return json.products ?? [];
}

async function fetchProduct(id: string): Promise<PcProduct> {
  const url = `${BASE}/api/product?t=${TOKEN}&id=${id}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch HTTP ${res.status} for id ${id}`);
  return res.json() as Promise<PcProduct>;
}

function cents(v: number | undefined): string {
  if (v == null || v === 0) return "—";
  return `$${(v / 100).toFixed(2)}`;
}

// Pull out the price fields that matter for our trust-model decision
function summarise(p: PcProduct) {
  return {
    id: p.id,
    name: p["product-name"],
    console: p["console-name"],
    released: p["release-date"] ?? "—",
    ungraded: cents(p["loose-price"]),
    "graded-generic": cents(p["graded-price"]),
    "psa-9": cents(p["psa-9-price"]),
    "psa-10": cents(p["psa-10-price"]),
    "9.5-slab": cents(p["box-only-price"]),
  };
}

async function run() {
  for (const probe of PROBES) {
    console.log(`\n${"─".repeat(72)}`);
    console.log(`PROBE: ${probe.label}`);
    console.log(`query: "${probe.query}"`);

    let results: PcProduct[];
    try {
      results = await search(probe.query);
    } catch (e) {
      console.log(`  search error: ${e}`);
      continue;
    }

    if (results.length === 0) {
      console.log("  → no results");
      continue;
    }

    // Show top 3 matches so we can judge name-matching quality
    const top = results.slice(0, 3);
    console.log(`  ${results.length} result(s); showing top ${top.length}:`);

    for (const hit of top) {
      console.log(`\n  [${hit.id}] ${hit["product-name"]} (${hit["console-name"]})`);

      // Fetch full product detail for the first hit only
      if (hit === top[0]) {
        let detail: PcProduct;
        try {
          detail = await fetchProduct(hit.id);
        } catch (e) {
          console.log(`    fetch error: ${e}`);
          continue;
        }
        const s = summarise(detail);
        console.log("    PRICES:");
        console.log(`      ungraded (loose-price) : ${s.ungraded}`);
        console.log(`      psa-9                  : ${s["psa-9"]}`);
        console.log(`      psa-10                 : ${s["psa-10"]}`);
        console.log(`      9.5 slab (box-only)    : ${s["9.5-slab"]}`);
        console.log(`      graded generic         : ${s["graded-generic"]}`);
        console.log(`      released               : ${s.released}`);

        // Dump ALL non-zero price fields so we can see the full ladder
        const priceFields = Object.entries(detail)
          .filter(([k, v]) => k.includes("price") && typeof v === "number" && v > 0)
          .map(([k, v]) => `${k}: ${cents(v as number)}`);
        if (priceFields.length > 0) {
          console.log(`    ALL PRICE FIELDS: ${priceFields.join(" | ")}`);
        }
      } else {
        // Just show search-hit name for other matches (judge match quality)
        console.log(`    (search hit — not fetched)`);
      }
    }

    // Throttle to stay inside the 1 call/sec rate limit
    await new Promise((r) => setTimeout(r, 1200));
  }

  console.log(`\n${"─".repeat(72)}`);
  console.log("Done. Questions to answer:");
  console.log("  1. Does loose-price look like a real sold average (not inflated asking)?");
  console.log("  2. Are name matches accurate enough to trust without a verification step?");
  console.log("  3. Does the PPT-covered control card (Charizard ex 199/165) have a value,");
  console.log("     and does it roughly agree with our PPT comp?");
}

run().catch((e) => { console.error(e); process.exit(1); });
