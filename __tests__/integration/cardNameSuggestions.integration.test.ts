// DB-backed integration test for header-search name suggestions
// (migration 20261083000000).
//
// What only a real Postgres can answer:
//   1. card_name_base() — the ONE base-name definition — strips exactly the
//      print-run / collector-number qualifiers it should, and nothing else
//      (internal hyphens, name-part numbers, ex vs EX all survive).
//   2. The suggestion COUNT equals what the /search exact base-name filter
//      returns through pokemon_card_images_with_market_activity — the whole
//      contract of "Pikachu ex (19)" — and sealed rows never count.
//   3. suggest_card_names() returns prefix matches, and fuzzy matches ONLY
//      when prefix finds nothing; under 3 characters returns nothing; the
//      limit is clamped to 1..20.
//   4. The access posture: anon CAN read the suggestion table, call the RPC
//      and see name_base on the view; anon/signed-in users CANNOT write the
//      table or call the cron-only refresh (invariant #9).
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ apply 20261083000000)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration
//
// Assumes the local database holds the real catalog for the real-name cases
// (Pikachu, Mr. Mime, charzard -> Charizard). The fixture cases use their own
// transient rows under a per-run letter-only marker, so sibling suites
// running in parallel (which insert their own transient catalog rows) cannot
// disturb them, and neither can the catalog.

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping cardNameSuggestions.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

type SuggestionRow = { display_name: string; card_count: number; match_kind: "prefix" | "fuzzy" };

/** Base-26 letters, so the marker is one alphanumeric word with no digits. */
function toLetters(n: number): string {
  let s = "";
  let v = n;
  do {
    s = String.fromCharCode(97 + (v % 26)) + s;
    v = Math.floor(v / 26);
  } while (v > 0);
  return s;
}

describeIfEnabled("header-search name suggestions (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const STAMP = Date.now();
  // e.g. "Zqbcdefghi" — a word no real card shares.
  const M = `Zq${toLetters(STAMP)}`;
  const m = M.toLowerCase();

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let user: SupabaseClient;
  let userId: string | null = null;
  const insertedProductIds: number[] = [];

  // [name, card_number] — card_number '' / null are SEALED and must not count.
  const FIXTURE: Array<[string, string | null]> = [
    [`${M}mon - 001/100`, "001/100"], // dash suffix
    [`${M}mon (Cosmos Holo)`, "002/100"], // parens
    [`${M}mon [Staff]`, "003/100"], // brackets
    [`${M}mon (Delta Species - Attack Forme)`, "004/100"], // unclosed after dash strip
    [`${M}mon 061/197`, "005/100"], // trailing number, no spaced dash
    [`${M}mon ex`, "006/100"], // modern ex
    [`${M}mon EX - 12/99`, "007/100"], // BW/XY EX — a DIFFERENT suggestion
    [`Porygon-${M} GX`, "008/100"], // internal hyphen kept
    [`${M}mon Booster Box`, ""], // sealed (blank number)
    [`${M}mon Elite Trainer Box`, null], // sealed (null number)
  ];

  const suggest = async (client: SupabaseClient, term: string, limit?: number) => {
    const { data, error } = await client.rpc(
      "suggest_card_names",
      limit === undefined ? { p_term: term } : { p_term: term, p_limit: limit },
    );
    expect(error).toBeNull();
    return (data ?? []) as SuggestionRow[];
  };

  const baseName = async (name: string) => {
    const { data, error } = await anon.rpc("card_name_base", { p_name: name });
    expect(error).toBeNull();
    return data as string;
  };

  /** What the /search exact base-name filter returns, counted. */
  const exactViewCount = async (client: SupabaseClient, display: string) => {
    const { count, error } = await client
      .from("pokemon_card_images_with_market_activity")
      .select("id", { count: "exact", head: true })
      .eq("name_base", display)
      .not("card_number", "is", null)
      .neq("card_number", "");
    expect(error).toBeNull();
    return count ?? 0;
  };

  const tableRow = async (display: string) => {
    const { data, error } = await anon
      .from("pokemon_card_name_suggestions")
      .select("display_name, name_lc, card_count")
      .eq("display_name", display)
      .maybeSingle();
    expect(error).toBeNull();
    return data as { display_name: string; name_lc: string; card_count: number } | null;
  };

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error("SUPABASE_SERVICE_ROLE_KEY is required (see this file's header).");
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: `zzsug${STAMP}@example.com`,
      password: "test-password-1234",
      email_confirm: true,
    });
    if (createErr) throw createErr;
    userId = created.user?.id ?? null;
    user = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: signInErr } = await user.auth.signInWithPassword({
      email: `zzsug${STAMP}@example.com`,
      password: "test-password-1234",
    });
    if (signInErr) throw signInErr;

    // Far out of the way of any real/seeded tcgplayer_product_id.
    const base = 970_000_000 + (STAMP % 1_000_000);
    const rows = FIXTURE.map(([name, card_number], i) => ({
      tcgplayer_product_id: base + i,
      name,
      card_number,
      card_set: `ZZSUG${STAMP}`,
      series: `ZZSUG${STAMP}`,
    }));
    const { data, error } = await admin
      .from("pokemon_card_images")
      .insert(rows)
      .select("tcgplayer_product_id");
    if (error) throw error;
    for (const r of data ?? []) insertedProductIds.push(r.tcgplayer_product_id as number);

    // The vocabulary is a daily snapshot; rebuild it so it carries the fixture.
    const { error: refreshErr } = await admin.rpc("refresh_card_name_suggestions");
    if (refreshErr) throw refreshErr;
  }, 60_000);

  afterAll(async () => {
    if (admin && insertedProductIds.length > 0) {
      await admin.from("pokemon_card_images").delete().in("tcgplayer_product_id", insertedProductIds);
      // Leave the vocabulary without this run's fixture names.
      await admin.rpc("refresh_card_name_suggestions");
    }
    if (admin && userId) await admin.auth.admin.deleteUser(userId);
  }, 60_000);

  describe("card_name_base() — the one base-name rule", () => {
    it.each([
      ["Armarouge - 027/198", "Armarouge"],
      ["Nemona - Pikachu 33", "Nemona"],
      ["Pikachu (Cosmos Holo)", "Pikachu"],
      ["Gigalith 53/98 (Prerelease) [Staff]", "Gigalith"],
      ["Deoxys (Delta Species", "Deoxys"],
      ["Psychic Energy (#10 - Latias)", "Psychic Energy"],
      ["Finizen 061/197", "Finizen"],
      ["Electivire- 43/147 (#32 Pikachu Stamped)", "Electivire"],
      ["Charizard ex -196", "Charizard ex"],
      ["Rayquaza EX -BW47", "Rayquaza EX"],
      ["Porygon-Z GX", "Porygon-Z GX"],
      ["Mr. Mime", "Mr. Mime"],
      ["Farfetch'd", "Farfetch'd"],
      ["Energy Removal 2", "Energy Removal 2"],
      ["Porygon2", "Porygon2"],
      ["Team Galactic's Invention G-101 Energy Gain", "Team Galactic's Invention G-101 Energy Gain"],
      ["Pikachu ex", "Pikachu ex"],
      ["Pikachu EX", "Pikachu EX"],
    ])("%s -> %s", async (input, expected) => {
      expect(await baseName(input)).toBe(expected);
    });
  });

  describe("the suggestion vocabulary", () => {
    it("collapses every qualified printing onto one base name, counting singles only", async () => {
      // 5 singles share the base name; the two sealed rows do not count.
      const row = await tableRow(`${M}mon`);
      expect(row).not.toBeNull();
      expect(row!.card_count).toBe(5);
      expect(row!.name_lc).toBe(`${m}mon`);
    });

    it("keeps ex and EX as different suggestions", async () => {
      expect((await tableRow(`${M}mon ex`))?.card_count).toBe(1);
      expect((await tableRow(`${M}mon EX`))?.card_count).toBe(1);
    });

    it("keeps an internal hyphen", async () => {
      expect((await tableRow(`Porygon-${M} GX`))?.card_count).toBe(1);
    });

    it("never suggests a sealed-only name", async () => {
      expect(await tableRow(`${M}mon Booster Box`)).toBeNull();
      expect(await tableRow(`${M}mon Elite Trainer Box`)).toBeNull();
    });

    it("count equals the exact base-name filter through the view (fixture)", async () => {
      for (const d of [`${M}mon`, `${M}mon ex`, `${M}mon EX`, `Porygon-${M} GX`]) {
        const row = await tableRow(d);
        expect(row?.card_count).toBe(await exactViewCount(anon, d));
      }
    });

    it("count equals the exact base-name filter through the view (real catalog)", async () => {
      for (const d of ["Pikachu", "Pikachu ex", "Pikachu EX", "Mr. Mime", "Rare Candy"]) {
        const row = await tableRow(d);
        expect(row).not.toBeNull();
        expect(row!.card_count).toBeGreaterThan(0);
        expect(row!.card_count).toBe(await exactViewCount(anon, d));
      }
    });
  });

  describe("suggest_card_names()", () => {
    it("prefix-matches the start of any word, ordered by count", async () => {
      const rows = await suggest(anon, m.slice(0, 6));
      const names = rows.map((r) => r.display_name);
      expect(names).toEqual(
        expect.arrayContaining([`${M}mon`, `${M}mon ex`, `${M}mon EX`, `Porygon-${M} GX`]),
      );
      expect(rows.every((r) => r.match_kind === "prefix")).toBe(true);
      expect(rows[0].display_name).toBe(`${M}mon`);
      expect(rows[0].card_count).toBe(5);
      // count desc, then display_name asc
      for (let i = 1; i < rows.length; i++) {
        expect(rows[i - 1].card_count).toBeGreaterThanOrEqual(rows[i].card_count);
      }
    });

    it("ANDs every typed token", async () => {
      const rows = await suggest(anon, `${m}mon e`);
      expect(rows.map((r) => r.display_name).sort()).toEqual([`${M}mon EX`, `${M}mon ex`].sort());
    });

    it("matches a word after an internal hyphen", async () => {
      const rows = await suggest(anon, `porygon ${m}`);
      expect(rows.map((r) => r.display_name)).toEqual([`Porygon-${M} GX`]);
    });

    it("returns real-catalog prefix matches", async () => {
      const pik = await suggest(anon, "pik");
      expect(pik).toHaveLength(8);
      expect(pik[0]).toEqual({ display_name: "Pikachu", card_count: expect.any(Number), match_kind: "prefix" });
      const mime = await suggest(anon, "mr mi");
      expect(mime[0].display_name).toBe("Mr. Mime");
    });

    it("falls back to fuzzy only when prefix finds nothing", async () => {
      const rows = await suggest(anon, "charzard");
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.match_kind === "fuzzy")).toBe(true);
      expect(rows[0].display_name).toBe("Charizard");
      // A term with prefix hits never mixes in fuzzy rows.
      const pref = await suggest(anon, "chari");
      expect(pref.every((r) => r.match_kind === "prefix")).toBe(true);
    });

    it("returns nothing for garbage", async () => {
      expect(await suggest(anon, "qqqqzzzz")).toEqual([]);
    });

    it("returns nothing under 3 alphanumeric characters", async () => {
      expect(await suggest(anon, "ab")).toEqual([]);
      expect(await suggest(anon, "  a  b ")).toEqual([]);
      expect(await suggest(anon, "!!!")).toEqual([]);
      expect(await suggest(anon, "")).toEqual([]);
    });

    it("clamps the limit to 1..20 and defaults to 8", async () => {
      expect(await suggest(anon, "pik")).toHaveLength(8);
      expect(await suggest(anon, "pik", 3)).toHaveLength(3);
      expect(await suggest(anon, "pik", 0)).toHaveLength(1);
      expect(await suggest(anon, "pik", 500)).toHaveLength(20);
    });

    it("tolerates an oversized term", async () => {
      const { error } = await anon.rpc("suggest_card_names", { p_term: "pikachu ".repeat(200) });
      expect(error).toBeNull();
    });

    it("is callable by a signed-in user", async () => {
      const rows = await suggest(user, "pik");
      expect(rows[0]?.display_name).toBe("Pikachu");
    });
  });

  describe("access posture", () => {
    it("lets anon read the suggestion table", async () => {
      const { data, error } = await anon.from("pokemon_card_name_suggestions").select("display_name").limit(1);
      expect(error).toBeNull();
      expect(data?.length).toBe(1);
    });

    it("exposes name_base on the grid view to anon", async () => {
      const { data, error } = await anon
        .from("pokemon_card_images_with_market_activity")
        .select("name, name_base")
        .eq("name_base", "Pikachu")
        .limit(1);
      expect(error).toBeNull();
      expect(data?.[0]?.name_base).toBe("Pikachu");
    });

    it("refuses client writes to the suggestion table", async () => {
      for (const client of [anon, user]) {
        const ins = await client
          .from("pokemon_card_name_suggestions")
          .insert({ display_name: `zzsug${STAMP}`, name_lc: `zzsug${STAMP}`, card_count: 1 });
        expect(ins.error).not.toBeNull();
        const del = await client.from("pokemon_card_name_suggestions").delete().eq("display_name", "Pikachu");
        expect(del.error).not.toBeNull();
      }
      expect(await tableRow("Pikachu")).not.toBeNull();
    });

    it("keeps the refresh function off the client", async () => {
      expect((await anon.rpc("refresh_card_name_suggestions")).error).not.toBeNull();
      expect((await user.rpc("refresh_card_name_suggestions")).error).not.toBeNull();
    });
  });
});
