import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { CardArt } from "./ui";

/** Three of today's biggest movers, as decoration. Renders nothing without them. */
function useFanCards() {
  return useQuery({
    queryKey: ["account-fan-cards"],
    staleTime: 1000 * 60 * 30,
    retry: false,
    queryFn: async () => {
      const hot = await supabase
        .from("dashboard_hot_movers")
        .select("pokemon_card_image_id")
        .order("rank", { ascending: true })
        .limit(3);
      if (hot.error) throw hot.error;
      const ids = (hot.data ?? []).map((r) => r.pokemon_card_image_id as string);
      if (ids.length < 3) return [];
      const cards = await supabase
        .from("pokemon_card_images")
        .select("id, name, image_url")
        .in("id", ids);
      if (cards.error) throw cards.error;
      return (cards.data ?? []) as { id: string; name: string; image_url: string | null }[];
    },
  });
}

export default function HeroFan() {
  const { data } = useFanCards();
  if (!data || data.length < 3) return null;
  return (
    <div className="ac-fan" aria-hidden="true">
      {data.map((c) => (
        <CardArt key={c.id} name={c.name} imageUrl={c.image_url} seed={c.id} />
      ))}
    </div>
  );
}
