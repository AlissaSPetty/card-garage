import type { Session } from "@supabase/supabase-js";
import { Page, Hero } from "./ui";

export default function MoversPage(_props: { session: Session | null }) {
  return <Page hero={<Hero title="24 biggest movers" />}>{null}</Page>;
}
