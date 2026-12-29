import type { Session } from "@supabase/supabase-js";
import { Page, Hero } from "../ui";

export default function EverythingPage(_props: { session: Session }) {
  return <Page hero={<Hero title="Everything you have" />}>{null}</Page>;
}
