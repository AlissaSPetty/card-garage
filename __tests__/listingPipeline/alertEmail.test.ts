import {
  bundleAlertIds,
  composeAlertEmail,
  type DueGradedAlert,
  type DueHotMoverAlert,
  type DueSoldAlert,
  fmtCents,
  groupAlertsByUser,
  type UserAlertBundle,
} from "../../supabase/functions/_shared/listing/alert_email";

const sold: DueSoldAlert = {
  alert_id: "a1",
  user_id: "u1",
  pokemon_card_image_id: "card-1",
  card_type: "Holo",
  alert_kind: "sold_above",
  threshold_cents: 5000,
  card_name: "Charizard",
  average_price_cents: 6150,
  sample_size: 4,
  source: "observed",
};

const hotMover: DueHotMoverAlert = {
  alert_id: "a2",
  user_id: "u1",
  pokemon_card_image_id: "card-2",
  card_name: "Pikachu",
  entered_at: "2026-07-15T00:00:00Z",
};

const graded: DueGradedAlert = {
  alert_id: "a3",
  user_id: "u2",
  pokemon_card_image_id: "card-3",
  grading_company: "PSA",
  grade: "10",
  alert_kind: "graded_sold_below",
  threshold_cents: 120000,
  card_name: "Lugia",
  current_price_cents: 99999,
  sale_count: 1,
};

describe("fmtCents", () => {
  it("formats dollars with two decimals and thousands separators", () => {
    expect(fmtCents(5000)).toBe("$50.00");
    expect(fmtCents(123456789)).toBe("$1,234,567.89");
    expect(fmtCents(1)).toBe("$0.01");
  });
});

describe("groupAlertsByUser", () => {
  it("splits alerts into per-user bundles across all three kinds", () => {
    const byUser = groupAlertsByUser([sold], [hotMover], [graded]);
    expect(byUser.size).toBe(2);
    expect(byUser.get("u1")).toEqual({
      sold: [sold],
      hotMover: [hotMover],
      graded: [],
    });
    expect(byUser.get("u2")).toEqual({
      sold: [],
      hotMover: [],
      graded: [graded],
    });
  });
});

describe("bundleAlertIds", () => {
  it("collects every alert id in the bundle", () => {
    const bundle: UserAlertBundle = {
      sold: [sold],
      hotMover: [hotMover],
      graded: [graded],
    };
    expect(bundleAlertIds(bundle).sort()).toEqual(["a1", "a2", "a3"]);
  });
});

describe("composeAlertEmail", () => {
  it("singular subject for one alert, plural otherwise", () => {
    const one = composeAlertEmail(
      { sold: [sold], hotMover: [], graded: [] },
      "",
    );
    expect(one.subject).toMatch(/^1 price alert triggered/);
    const three = composeAlertEmail(
      { sold: [sold], hotMover: [hotMover], graded: [graded] },
      "",
    );
    expect(three.subject).toMatch(/^3 price alerts triggered/);
  });

  it("renders each alert kind with prices formatted from cents", () => {
    const { text } = composeAlertEmail(
      { sold: [sold], hotMover: [hotMover], graded: [graded] },
      "",
    );
    expect(text).toContain(
      "Charizard (Holo) sold above your $50.00 threshold — recent eBay sold average $61.50 (4 sales)",
    );
    expect(text).toContain("Pikachu entered the Hot 24 price movers");
    expect(text).toContain(
      "Lugia (PSA 10) sold below your $1,200.00 threshold — current graded price $999.99 (1 sale)",
    );
  });

  it("names PokemonPriceTracker as the source instead of claiming 'eBay sold'", () => {
    // PPT is a third-party aggregate — the copy must not imply we pulled the
    // sold data from eBay ourselves (mirrors soldMetaDescriptionPhrase).
    const ppt: DueSoldAlert = { ...sold, source: "pokemonpricetracker" };
    const { text } = composeAlertEmail({ sold: [ppt], hotMover: [], graded: [] }, "");
    expect(text).toContain(
      "Charizard (Holo) sold above your $50.00 threshold — recent sold average $61.50 via PokemonPriceTracker (4 sales)",
    );
    expect(text).not.toContain("eBay sold average");
  });

  it("keeps 'eBay sold average' for our own observed / legacy real-sold sources", () => {
    for (const source of ["observed", "finding_api", "marketplace_insights"]) {
      const { text } = composeAlertEmail(
        { sold: [{ ...sold, source }], hotMover: [], graded: [] },
        "",
      );
      expect(text).toContain("recent eBay sold average $61.50 (4 sales)");
    }
  });

  it("names PriceCharting and omits the sale-count clause when none is published", () => {
    // PriceCharting returns a bare current aggregate — no count exists, so
    // market_sold_comps.sample_size is NULL. The line must name the vendor and
    // must NOT invent "(0 sales)" / "(1 sale)" under a real price.
    const pc: DueSoldAlert = { ...sold, source: "pricecharting", sample_size: null };
    const { text } = composeAlertEmail({ sold: [pc], hotMover: [], graded: [] }, "");
    expect(text).toContain(
      "Charizard (Holo) sold above your $50.00 threshold — recent sold average $61.50 via PriceCharting",
    );
    expect(text).not.toContain("sale");
    expect(text).not.toContain("eBay sold average");
  });

  it("omits the sale-count clause for ANY source with a null count", () => {
    const { text } = composeAlertEmail(
      { sold: [{ ...sold, source: "observed", sample_size: null }], hotMover: [], graded: [] },
      "",
    );
    expect(text).toContain("recent eBay sold average $61.50");
    expect(text).not.toContain("(0 sales)");
    expect(text).not.toContain("(1 sale)");
  });

  it("claims no provenance for an unexpected/null source", () => {
    const { text } = composeAlertEmail(
      { sold: [{ ...sold, source: null }], hotMover: [], graded: [] },
      "",
    );
    expect(text).toContain("recent sold average $61.50 (4 sales)");
    expect(text).not.toContain("eBay sold average");
    expect(text).not.toContain("PokemonPriceTracker");
  });

  it("links card lines and the alerts page when appUrl is set, omits when blank", () => {
    const withUrl = composeAlertEmail(
      { sold: [sold], hotMover: [], graded: [] },
      "https://app.example.com/",
    );
    expect(withUrl.html).toContain('href="https://app.example.com/card/card-1"');
    expect(withUrl.html).toContain('href="https://app.example.com/alerts"');
    expect(withUrl.text).toContain(
      "Manage your alerts: https://app.example.com/alerts",
    );

    const withoutUrl = composeAlertEmail(
      { sold: [sold], hotMover: [], graded: [] },
      "",
    );
    expect(withoutUrl.html).not.toContain("href=");
    expect(withoutUrl.text).not.toContain("Manage your alerts");
  });

  it("escapes HTML in card names", () => {
    const nasty = { ...sold, card_name: 'Mew <script>"x"&</script>' };
    const { html } = composeAlertEmail(
      { sold: [nasty], hotMover: [], graded: [] },
      "",
    );
    expect(html).toContain("Mew &lt;script&gt;&quot;x&quot;&amp;&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("never includes an email address anywhere in the composed output", () => {
    const { subject, text, html } = composeAlertEmail(
      { sold: [sold], hotMover: [hotMover], graded: [graded] },
      "https://app.example.com",
    );
    for (const part of [subject, text, html]) {
      expect(part).not.toMatch(/@/);
    }
  });
});
