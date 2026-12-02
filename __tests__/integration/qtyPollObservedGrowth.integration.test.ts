// DB-backed test for 20261090000000_qty_poll_double_volume_ge20_bias.sql and
// 20261091000000_digest_observed_sales_ge20.sql:
//   * market_observed_qty_poll_targets() tier composition — 60% revisit share,
//     the >= $20 revisit reservation, the Tier 1/2 first-look reserve, the
//     >= $20 vintage first-look reservation, card-breadth ordering, and
//     fall-through when a reserved tier is empty;
//   * browse_getitem_budget cap 800 (column default, cold-start fallback,
//     carry-forward) and the 12x/day cron;
//   * the three new observed_*_ge20 digest metrics.
//
// How: every scenario runs inside BEGIN … ROLLBACK through psql as postgres
// (all three functions are EXECUTE-revoked from the API roles — invariant #9
// — so PostgREST cannot drive them). Each scenario first empties the tables
// the target function reads (qty observations, BIN observations, ended
// listings, hot movers) INSIDE the transaction, so the local DB's own rows
// never leak into the assertions and nothing persists.
//
// Listing ids encode their category, e.g. "R-HI-07" (revisit, card >= $20),
// "F-VI-c12-1" (first look, vintage >= $20 card #12, listing 1).
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start
//   RUN_DB_INTEGRATION_TESTS=1 npm run test:integration -- qtyPollObservedGrowth
// Container defaults to supabase_db_tcgcard-research-price-app; override with
// SUPABASE_DB_CONTAINER.

import { execFileSync } from "node:child_process";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping qtyPollObservedGrowth.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";

// Card id blocks (uuid tail = block * 1000 + n).
const MODERN_HI = 1; // >= $20, 2021
const VINTAGE_HI = 2; // >= $20, 1999
const CHEAP = 3; // $4 — broad (>= $3) but < $20
const NEWEST = 4; // $1, in a code-prefixed set released today
const HOT = 5; // $1, in dashboard_hot_movers

function cardId(block: number, n: number): string {
  return `00000000-0000-4000-8090-${String(block * 1000 + n).padStart(12, "0")}`;
}

function setupCards(): string[] {
  const card = (block: number, n: number, name: string, set: string, release: string, cents: number) =>
    `('${cardId(block, n)}', 'P2 ${name} ${n}', '${n}', '${set}', 'P2 Test Series', ${9_090_000 + block * 1000 + n}, ${cents},
      '{"Normal": {"market_cents": ${cents}}}'::jsonb, date '${release}')`;
  const rows: string[] = [];
  for (let n = 1; n <= 80; n++) rows.push(card(MODERN_HI, n, "modern hi", "P2 Test Modern", "2021-01-01", 5000));
  for (let n = 1; n <= 40; n++) rows.push(card(VINTAGE_HI, n, "vintage hi", "P2 Test Vintage", "1999-01-09", 5000));
  for (let n = 1; n <= 40; n++) rows.push(card(CHEAP, n, "cheap", "P2 Test Cheap", "2021-01-01", 400));
  // Code-prefixed + released today → one of newest_release_card_sets(5).
  for (let n = 1; n <= 20; n++) rows.push(card(NEWEST, n, "newest", "ZZ9: P2 Test Newest", new Date().toISOString().slice(0, 10), 100));
  rows.push(card(HOT, 1, "hot", "P2 Test Hot", "2021-01-01", 100));
  return [
    "delete from public.market_listing_qty_observations;",
    "delete from public.market_rss_active_observations;",
    "delete from public.market_listing_qty_ended;",
    "delete from public.dashboard_hot_movers;",
    `insert into public.pokemon_card_images
       (id, name, card_number, card_set, series, tcgplayer_product_id, tcgplayer_price_cents,
        tcgplayer_prices_by_finish, set_release_date)
     values ${rows.join(",\n")};`,
    `insert into public.dashboard_hot_movers
       (pokemon_card_image_id, rank, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign)
     values ('${cardId(HOT, 1)}', 1, 500, 1);`,
  ];
}

/** A prior qty reading → revisit-eligible (>= 12 h old, < 14 d). */
function revisit(item: string, block: number, n: number, hoursAgo: number): string {
  return `insert into public.market_listing_qty_observations
            (ebay_item_id, pokemon_card_image_id, card_type, price_cents, sold_quantity, available_quantity, observed_at)
          values ('${item}', '${cardId(block, n)}', 'Normal', 1000, 0, 1, now() - interval '${hoursAgo} hours');`;
}

/** A BIN-crawl sighting with no qty reading → first-look candidate. */
function firstLook(item: string, block: number, n: number): string {
  return `insert into public.market_rss_active_observations
            (pokemon_card_image_id, card_type, ebay_item_id, price_cents, observed_at)
          values ('${cardId(block, n)}', 'Normal', '${item}', 1000, now() - interval '1 day');`;
}

const pad = (n: number) => String(n).padStart(2, "0");

function runTargets(seed: string[], limit = 60): string[] {
  const script = [
    "\\set ON_ERROR_STOP 1",
    "begin;",
    ...setupCards(),
    ...seed,
    `select 'ROW:' || t.ebay_item_id from public.market_observed_qty_poll_targets(${limit}) t;`,
    "rollback;",
  ].join("\n");
  return psql(script)
    .split("\n")
    .filter((l) => l.startsWith("ROW:"))
    .map((l) => l.slice(4));
}

function psql(input: string): string {
  try {
    return execFileSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
      { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    throw new Error(`psql failed:\n${err.stderr ?? ""}\n${err.stdout ?? ""}`);
  }
}

const count = (rows: string[], prefix: string) => rows.filter((r) => r.startsWith(prefix)).length;
const cardOf = (item: string) => item.split("-")[2]; // "F-HI-c12-1" → "c12"

describeIfEnabled("20261090000000 qty-poll target composition (integration)", () => {
  it("full supply: 60% revisits split half >= $20 / half oldest-first; first look 6 newest-hot + 6 vintage + 12 >= $20", () => {
    const seed: string[] = [];
    // 40 >= $20 revisits (20 h old) and 40 cheap revisits that are OLDER (30 h):
    // without the reservation, oldest-first would hand all 36 slots to cheap.
    for (let n = 1; n <= 40; n++) seed.push(revisit(`R-HI-${pad(n)}`, MODERN_HI, n, 20));
    for (let n = 1; n <= 40; n++) seed.push(revisit(`R-LO-${pad(n)}`, CHEAP, n, 30));
    // First look: modern >= $20 on 40 UNSEEDED cards (41-80), 20 vintage, 30
    // cheap broad, 20 newest, 1 hot. Modern and vintage tie on the breadth key
    // and "F-HI" sorts before "F-VI", so without the vintage reservation the
    // >= $20 tier would take zero vintage — the 6 below are the reservation.
    for (let n = 41; n <= 80; n++) seed.push(firstLook(`F-HI-c${pad(n)}-1`, MODERN_HI, n));
    for (let n = 1; n <= 20; n++) seed.push(firstLook(`F-VI-c${pad(n)}-1`, VINTAGE_HI, n));
    for (let n = 1; n <= 30; n++) seed.push(firstLook(`F-LO-c${pad(n)}-1`, CHEAP, n));
    for (let n = 1; n <= 20; n++) seed.push(firstLook(`F-NW-c${pad(n)}-1`, NEWEST, n));
    seed.push(firstLook("F-HT-c01-1", HOT, 1));

    const rows = runTargets(seed);
    expect(rows).toHaveLength(60);
    expect(new Set(rows).size).toBe(60);
    // Revisit share: 36 of 60 = 60%, and they come first.
    expect(count(rows, "R-")).toBe(36);
    expect(rows.slice(0, 36).every((r) => r.startsWith("R-"))).toBe(true);
    // >= $20 revisit reservation: 18 (half), the other 18 oldest-first = cheap.
    expect(count(rows, "R-HI-")).toBe(18);
    expect(count(rows, "R-LO-")).toBe(18);
    // First look: ceil(25% of 24) = 6 newest/hot (newest first) …
    expect(count(rows, "F-NW-")).toBe(6);
    expect(count(rows, "F-HT-")).toBe(0);
    // … ceil(30% of 18) = 6 vintage >= $20, the remaining 12 >= $20, no cheap.
    expect(count(rows, "F-VI-")).toBe(6);
    expect(count(rows, "F-HI-")).toBe(12);
    expect(count(rows, "F-LO-")).toBe(0);
    // Step order: newest/hot reserve, then vintage, then >= $20.
    expect(rows.slice(36, 42).every((r) => r.startsWith("F-NW-"))).toBe(true);
    expect(rows.slice(42, 48).every((r) => r.startsWith("F-VI-"))).toBe(true);
  });

  it(">= $20 first look prefers cards with no live seeded listing, and one listing per card before a second", () => {
    const seed: string[] = [];
    // Cards 1-20 seeded (a revisit exists); cards 21-40 not.
    for (let n = 1; n <= 20; n++) seed.push(revisit(`R-HI-${pad(n)}`, MODERN_HI, n, 20));
    for (let n = 1; n <= 40; n++) seed.push(firstLook(`F-HI-c${pad(n)}-1`, MODERN_HI, n));
    // Extra listings on unseeded cards 21-30: must not be picked while other
    // unseeded cards still have no pick.
    for (let n = 21; n <= 30; n++) {
      seed.push(firstLook(`F-HI-c${pad(n)}-2`, MODERN_HI, n));
      seed.push(firstLook(`F-HI-c${pad(n)}-3`, MODERN_HI, n));
    }
    const rows = runTargets(seed);
    // Revisits: only 20 eligible (all >= $20) → 20; first look gets 40.
    expect(count(rows, "R-HI-")).toBe(20);
    const hi = rows.filter((r) => r.startsWith("F-HI-"));
    // No newest/hot/vintage supply, so all 40 first-look slots are >= $20 …
    expect(hi).toHaveLength(40);
    // … the first 20 are the 20 UNSEEDED cards, one listing each.
    const firstTwenty = hi.slice(0, 20);
    expect(new Set(firstTwenty.map(cardOf)).size).toBe(20);
    expect(firstTwenty.every((r) => Number(cardOf(r).slice(1)) >= 21)).toBe(true);
    expect(firstTwenty.every((r) => r.endsWith("-1"))).toBe(true);
  });

  it("falls through: empty >= $20 revisit pool, no vintage, no newest/hot → cheap revisits, then >= $20, then Tier 3", () => {
    const seed: string[] = [];
    for (let n = 1; n <= 40; n++) seed.push(revisit(`R-LO-${pad(n)}`, CHEAP, n, 30));
    for (let n = 1; n <= 3; n++) seed.push(firstLook(`F-HI-c${pad(n)}-1`, MODERN_HI, n));
    for (let n = 1; n <= 40; n++) seed.push(firstLook(`F-LO-c${pad(n)}-1`, CHEAP, n));
    const rows = runTargets(seed);
    expect(rows).toHaveLength(60);
    // Revisit share is still 60% when that many are eligible.
    expect(count(rows, "R-LO-")).toBe(36);
    // Unused newest/hot + vintage reservations flow to >= $20 (3 exist), the
    // rest to Tier 3 — no slot wasted.
    expect(count(rows, "F-HI-")).toBe(3);
    expect(count(rows, "F-LO-")).toBe(21);
  });

  it("falls through: a short vintage pool hands its reserved slots to other >= $20 listings", () => {
    const seed: string[] = [];
    for (let n = 1; n <= 40; n++) seed.push(revisit(`R-LO-${pad(n)}`, CHEAP, n, 30));
    for (let n = 1; n <= 2; n++) seed.push(firstLook(`F-VI-c${pad(n)}-1`, VINTAGE_HI, n));
    for (let n = 1; n <= 40; n++) seed.push(firstLook(`F-HI-c${pad(n)}-1`, MODERN_HI, n));
    for (let n = 1; n <= 20; n++) seed.push(firstLook(`F-NW-c${pad(n)}-1`, NEWEST, n));
    const rows = runTargets(seed);
    expect(count(rows, "R-LO-")).toBe(36);
    expect(count(rows, "F-NW-")).toBe(6);
    expect(count(rows, "F-VI-")).toBe(2);
    expect(count(rows, "F-HI-")).toBe(16);
  });

  it("a short revisit pool spills its slots to first look (reservations scale with the larger first-look budget)", () => {
    const seed: string[] = [];
    for (let n = 1; n <= 5; n++) seed.push(revisit(`R-HI-${pad(n)}`, MODERN_HI, n, 20));
    for (let n = 1; n <= 40; n++) seed.push(firstLook(`F-HI-c${pad(n)}-1`, MODERN_HI, n));
    for (let n = 1; n <= 20; n++) seed.push(firstLook(`F-VI-c${pad(n)}-1`, VINTAGE_HI, n));
    for (let n = 1; n <= 20; n++) seed.push(firstLook(`F-NW-c${pad(n)}-1`, NEWEST, n));
    seed.push(firstLook("F-HT-c01-1", HOT, 1));
    const rows = runTargets(seed);
    expect(rows).toHaveLength(60);
    expect(count(rows, "R-HI-")).toBe(5);
    // First look 55: ceil(25%) = 14 newest/hot, ceil(30% of 41) = 13 vintage, 28 >= $20.
    expect(count(rows, "F-NW-") + count(rows, "F-HT-")).toBe(14);
    expect(count(rows, "F-VI-")).toBe(13);
    expect(count(rows, "F-HI-")).toBe(28);
  });

  it("never selects known-ended listings or listings read < 12 h ago", () => {
    const seed: string[] = [
      revisit("R-HI-01", MODERN_HI, 1, 20),
      revisit("R-HI-02", MODERN_HI, 2, 20),
      revisit("R-HI-03", MODERN_HI, 3, 2), // too recent
      "insert into public.market_listing_qty_ended (ebay_item_id, http_status) values ('R-HI-02', 404);",
    ];
    const rows = runTargets(seed);
    expect(rows).toEqual(["R-HI-01"]);
  });
});

describeIfEnabled("20261090000000 getItem budget + cadence (integration)", () => {
  it("caps at 800: column default, cold-start fallback, and carry-forward", () => {
    const out = psql(
      [
        "\\set ON_ERROR_STOP 1",
        "begin;",
        "select 'DEFAULT:' || column_default from information_schema.columns where table_schema='public' and table_name='browse_getitem_budget' and column_name='daily_cap';",
        "delete from public.browse_getitem_budget;",
        "select public.consume_browse_getitem_call(1);",
        "select 'COLD:' || daily_cap from public.browse_getitem_budget where day_utc = (now() at time zone 'utc')::date;",
        "delete from public.browse_getitem_budget;",
        "insert into public.browse_getitem_budget (day_utc, calls_used, daily_cap) values ((now() at time zone 'utc')::date - 1, 700, 800);",
        "select public.consume_browse_getitem_call(1);",
        "select 'CARRY:' || daily_cap from public.browse_getitem_budget where day_utc = (now() at time zone 'utc')::date;",
        // 799 used + 1 → allowed (800); the next is refused.
        "update public.browse_getitem_budget set calls_used = 799 where day_utc = (now() at time zone 'utc')::date;",
        "select 'AT_CAP:' || public.consume_browse_getitem_call(1);",
        "select 'OVER_CAP:' || public.consume_browse_getitem_call(1);",
        "select 'CRON:' || schedule from cron.job where jobname = 'market-observed-qty-poll';",
        "rollback;",
      ].join("\n"),
    );
    const get = (k: string) => out.split("\n").find((l) => l.startsWith(`${k}:`))?.slice(k.length + 1);
    expect(get("DEFAULT")).toBe("800");
    expect(get("COLD")).toBe("800");
    expect(get("CARRY")).toBe("800");
    expect(get("AT_CAP")).toBe("true");
    expect(get("OVER_CAP")).toBe("false");
    expect(get("CRON")).toBe("15 */2 * * *");
  });
});

describeIfEnabled("20261091000000 digest observed >= $20 metrics (integration)", () => {
  it("counts qty_delta sales on >= $20 cards in 24 h / distinct cards 24 h / distinct cards 30 d", () => {
    const sale = (item: string, block: number, n: number, ago: string) =>
      `insert into public.market_observed_sales
         (pokemon_card_image_id, card_type, ebay_item_id, price_cents, quantity, method, confidence, observed_at)
       values ('${cardId(block, n)}', 'Normal', '${item}', 5000, 1, 'qty_delta', 1.0, now() - interval '${ago}');`;
    const out = psql(
      [
        "\\set ON_ERROR_STOP 1",
        "begin;",
        ...setupCards(),
        "delete from public.market_observed_sales;",
        sale("S1", MODERN_HI, 1, "1 hour"), // 24h, card 1
        sale("S2", MODERN_HI, 1, "2 hours"), // 24h, card 1 again
        sale("S3", VINTAGE_HI, 1, "3 hours"), // 24h, vintage card 1
        sale("S4", MODERN_HI, 2, "10 days"), // 30d only
        sale("S5", MODERN_HI, 3, "40 days"), // outside 30d
        sale("S6", CHEAP, 1, "1 hour"), // < $20 — never counted
        "select 'RESULT:' || public.run_data_health_digest(false)::text;",
        "rollback;",
      ].join("\n"),
    );
    const line = out.split("\n").find((l) => l.startsWith("RESULT:"));
    if (!line) throw new Error(`no RESULT line:\n${out}`);
    const m = (JSON.parse(line.slice(7)) as { metrics: Record<string, unknown> }).metrics;
    expect(m.observed_sales_ge20_24h).toBe(3);
    expect(m.observed_cards_ge20_24h).toBe(2);
    expect(m.observed_cards_ge20_30d).toBe(3);
    // Additions only: pre-existing metrics still present.
    for (const k of ["qty_delta_30d", "qty_delta_newest_at", "sold_snapshots_by_source", "pricecharting_calls_24h"]) {
      expect(m).toHaveProperty(k);
    }
  });
});
