import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";

/** When a function last logged a successful run; null when there is none on record. */
export function useLastOkRun(functionName: string) {
  return useQuery({
    queryKey: ["admin-last-ok-run", functionName],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ingest_run_log")
        .select("ran_at")
        .eq("function_name", functionName)
        .eq("ok", true)
        .order("ran_at", { ascending: false })
        .limit(1);
      if (error) throw error;
      return (data as { ran_at: string }[] | null)?.[0]?.ran_at ?? null;
    },
    refetchInterval: 60_000,
  });
}
