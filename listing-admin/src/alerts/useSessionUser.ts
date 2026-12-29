import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "../supabaseClient";

/** The signed-in user, for a sheet that is opened without being handed a session. */
export function useSessionUser(): { user: User | null; ready: boolean } {
  const [state, setState] = useState<{ user: User | null; ready: boolean }>({ user: null, ready: false });
  useEffect(() => {
    let live = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (live) setState({ user: data.session?.user ?? null, ready: true });
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setState({ user: s?.user ?? null, ready: true }));
    return () => {
      live = false;
      data.subscription.unsubscribe();
    };
  }, []);
  return state;
}
