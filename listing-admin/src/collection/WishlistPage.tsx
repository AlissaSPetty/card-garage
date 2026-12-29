import type { Session } from "@supabase/supabase-js";
import { Page, Hero } from "../ui";

export default function WishlistPage(_props: { session: Session }) {
  return <Page hero={<Hero title="Your wishlist" />}>{null}</Page>;
}
