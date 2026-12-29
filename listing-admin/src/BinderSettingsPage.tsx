import type { Session } from "@supabase/supabase-js";
import { Page, Hero } from "./ui";

export default function BinderSettingsPage(_props: { session: Session }) {
  return <Page hero={<Hero title="Binder settings" />}>{null}</Page>;
}
