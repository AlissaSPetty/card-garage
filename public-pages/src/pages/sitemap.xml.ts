import type { APIRoute } from "astro";
import { getServiceClient, siteUrl } from "../lib/supabaseServer";
import { cardPath } from "../lib/slug";

type SitemapCard = {
  id: string;
  name: string;
  card_set: string | null;
  card_number: string | null;
  updated_at: string;
};

const CARD_SELECT = "id, name, card_set, card_number, updated_at";
// Keep the first sitemap well under the 50k-URL spec limit; grow into a
// sitemap index once we want the long tail of the 250k-card catalog.
const TOP_PRICED_LIMIT = 5000;

export const GET: APIRoute = async () => {
  const supabase = getServiceClient();

  // Hot movers first (highest crawl priority), then the highest-value cards.
  const { data: hotIds } = await supabase
    .from("dashboard_hot_movers")
    .select("pokemon_card_image_id");
  const hotIdList = (hotIds ?? [])
    .map((r) => (r as { pokemon_card_image_id: string }).pokemon_card_image_id)
    .filter(Boolean);

  const [{ data: hotCards }, { data: topCards }] = await Promise.all([
    hotIdList.length > 0
      ? supabase.from("pokemon_card_images").select(CARD_SELECT).in("id", hotIdList)
      : Promise.resolve({ data: [] as SitemapCard[] }),
    supabase
      .from("pokemon_card_images")
      .select(CARD_SELECT)
      .not("tcgplayer_price_cents", "is", null)
      .order("tcgplayer_price_cents", { ascending: false })
      .limit(TOP_PRICED_LIMIT),
  ]);

  const base = siteUrl();
  const seen = new Set<string>();
  const entries: string[] = [];
  const push = (card: SitemapCard, priority: string) => {
    if (seen.has(card.id)) return;
    seen.add(card.id);
    const lastmod = card.updated_at ? card.updated_at.slice(0, 10) : null;
    entries.push(
      `<url><loc>${base}${cardPath(card)}</loc>` +
        (lastmod ? `<lastmod>${lastmod}</lastmod>` : "") +
        `<priority>${priority}</priority></url>`,
    );
  };
  for (const c of (hotCards ?? []) as SitemapCard[]) push(c, "0.9");
  for (const c of (topCards ?? []) as SitemapCard[]) push(c, "0.6");

  // Static pages
  const staticEntries = [
    `<url><loc>${base}/how-we-calculate-prices</loc><priority>0.5</priority></url>`,
  ];

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
    staticEntries.join("") +
    entries.join("") +
    `</urlset>`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=21600",
    },
  });
};
