// DB-backed test for 20261085000000_digest_sold_source_silent.sql: the
// sold_snapshots_by_source metric and the sold_source_silent WARN inside the
// real run_data_health_digest().
//
// How: seeds market_sold_comp_snapshots rows for synthetic sources, calls
// run_data_health_digest(false) as postgres (it is EXECUTE-revoked from every
// API role — invariant #9 — so, like tcgcsvFailedGroupsAck.digest.sql, it is
// driven through psql, never PostgREST), reads issues + metrics back as JSON,
// then ROLLS BACK (the data_health_digest row it writes goes too). The local
// DB's own snapshot rows are left alone; assertions are scoped to the
// synthetic source names.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start
//   RUN_DB_INTEGRATION_TESTS=1 npm run test:integration -- soldSourceSilentDigest
// Container defaults to supabase_db_tcgcard-research-price-app; override with
// SUPABASE_DB_CONTAINER.

import { execFileSync } from "node:child_process";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping soldSourceSilentDigest.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_tcgcard-research-price-app";
const CARD = "00000000-0000-4000-8085-000000000001";

/** [source, rows in the prior window (now-9d, now-48h], rows in the last 48h] */
const SOURCES: [string | null, number, number][] = [
  ["zz_silent", 40, 0], // steady then nothing → flagged
  ["zz_silent_edge", 35, 0], // exactly at the threshold → flagged
  ["zz_alive", 40, 1], // one recent write → not flagged
  ["zz_thin", 34, 0], // under the threshold → not flagged
  [null, 50, 0], // null source → ignored entirely
];

function sql(): string {
  const out: string[] = [
    "\\set ON_ERROR_STOP 1",
    "begin;",
    `insert into public.pokemon_card_images (id, name, card_number, card_set, series, tcgplayer_product_id, tcgplayer_price_cents)
     values ('${CARD}', 'SILENT digest check', 'S-1', 'SILENT Test Set', 'SILENT Test Series', 980850001, 1000);`,
  ];
  for (const [source, prior, recent] of SOURCES) {
    const src = source == null ? "null" : `'${source}'`;
    // prior window: spread over 2d1h .. 8d23h ago; one row exactly at the
    // 48 h boundary belongs to the prior window (<= now() - 48h).
    out.push(
      `insert into public.market_sold_comp_snapshots (pokemon_card_image_id, card_type, average_price_cents, sample_size, source, ingested_at)
       select '${CARD}', 'Normal', 100, 1, ${src},
              case when g = 1 then now() - interval '48 hours'
                   else now() - interval '49 hours' - (g * interval '2 hours') end
         from generate_series(1, ${prior}) g;`,
    );
    if (recent > 0) {
      out.push(
        `insert into public.market_sold_comp_snapshots (pokemon_card_image_id, card_type, average_price_cents, sample_size, source, ingested_at)
         select '${CARD}', 'Normal', 100, 1, ${src}, now() - interval '1 hour' from generate_series(1, ${recent});`,
      );
    }
    // Outside both windows (> 9 d old): must not count anywhere.
    out.push(
      `insert into public.market_sold_comp_snapshots (pokemon_card_image_id, card_type, average_price_cents, sample_size, source, ingested_at)
       select '${CARD}', 'Normal', 100, 1, ${src}, now() - interval '10 days' from generate_series(1, 5);`,
    );
  }
  out.push(
    "select 'RESULT:' || public.run_data_health_digest(false)::text;",
    "rollback;",
  );
  return out.join("\n");
}

type Digest = {
  issues: { severity: string; code: string; detail: string }[];
  metrics: Record<string, unknown>;
};

function runDigest(): Digest {
  let stdout: string;
  try {
    stdout = execFileSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
      { input: sql(), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    throw new Error(`psql failed:\n${err.stderr ?? ""}\n${err.stdout ?? ""}`);
  }
  const line = stdout.split("\n").find((l) => l.startsWith("RESULT:"));
  if (!line) throw new Error(`no RESULT line in psql output:\n${stdout}`);
  return JSON.parse(line.slice("RESULT:".length)) as Digest;
}

describeIfEnabled("20261085000000 sold_source_silent digest WARN (integration)", () => {
  let d: Digest;
  beforeAll(() => {
    d = runDigest();
  });

  it("records per-source last_48h / prior_7d counts, excluding rows older than 9 days and null sources", () => {
    const by = d.metrics.sold_snapshots_by_source as Record<string, { last_48h: number; prior_7d: number }>;
    expect(by.zz_silent).toEqual({ last_48h: 0, prior_7d: 40 });
    expect(by.zz_silent_edge).toEqual({ last_48h: 0, prior_7d: 35 });
    expect(by.zz_alive).toEqual({ last_48h: 1, prior_7d: 40 });
    expect(by.zz_thin).toEqual({ last_48h: 0, prior_7d: 34 });
    expect(Object.keys(by)).not.toContain("null");
    expect(Object.keys(by)).not.toContain("none");
  });

  it("WARNs sold_source_silent for >= 35 prior and 0 in 48h — and only those", () => {
    const warns = d.issues.filter((i) => i.code === "sold_source_silent");
    expect(warns).toHaveLength(1);
    expect(warns[0].severity).toBe("warn");
    expect(warns[0].detail).toContain("zz_silent (40 in the prior 7d)");
    expect(warns[0].detail).toContain("zz_silent_edge (35 in the prior 7d)");
    expect(warns[0].detail).not.toContain("zz_alive");
    expect(warns[0].detail).not.toContain("zz_thin");
  });

  it("leaves the rest of the digest intact (spot-check pre-existing metrics)", () => {
    for (const k of ["runs_24h", "outlier_count", "sold_source_counts", "graded_summary_rows_total",
      "pricecharting_calls_24h", "sold_queue_ready_by_priority", "suspicious_release_date_count"]) {
      expect(d.metrics).toHaveProperty(k);
    }
  });
});
