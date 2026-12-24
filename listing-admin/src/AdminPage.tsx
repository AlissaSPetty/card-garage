import type { Session } from "@supabase/supabase-js";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { type Theme } from "./theme";
import SoldCompOutlierPanel, { OUTLIER_ROWS_KEY } from "./SoldCompOutlierPanel";
import SealedMsrpPanel from "./SealedMsrpPanel";
import AdminTabs from "./admin/AdminTabs";
import CronErrorsPanel from "./admin/CronErrorsPanel";
import FailedGroupsPanel from "./admin/FailedGroupsPanel";
import GuardSummary from "./admin/GuardSummary";
import HealthDigestPanel from "./admin/HealthDigestPanel";
import IngestRunLog from "./admin/IngestRunLog";
import PipelineTable from "./admin/PipelineTable";
import ZeroResultSearchesPanel from "./admin/ZeroResultSearchesPanel";
import { EMPTY_OUTLIER_FILTERS, applyOutlierFilters } from "./outlierReview";
import { supabase } from "./supabaseClient";

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

type AdminTabId = "health" | "review" | "catalog";

/** The tab in `?tab=`. Anything unknown is Health. */
function parseAdminTab(value: string | null): AdminTabId {
  return value === "review" || value === "catalog" ? value : "health";
}

/** Outliers left to review, counted with the panel's default filters. No badge at zero, while loading or on error. */
function ReviewBadge() {
  const { data: count, isError } = useQuery({
    // Under the rows key, so every review refreshes it.
    queryKey: [OUTLIER_ROWS_KEY, "unreviewed-count"],
    queryFn: async () => {
      const base = supabase
        .from("admin_sold_comp_outliers")
        .select("pokemon_card_image_id", { count: "exact", head: true });
      const { count, error } = await applyOutlierFilters(base, { ...EMPTY_OUTLIER_FILTERS, review: "unreviewed" });
      if (error) throw error;
      // HEAD request: postgrest-js turns a bodyless 404 into no error and no count.
      if (count == null) throw new Error("count missing");
      return count;
    },
    refetchInterval: 120_000,
  });
  if (isError || !count) return null;
  return (
    <>
      {" "}
      <span className="admin-status admin-status--warn admin-tab-badge">
        {count.toLocaleString("en-US")}
        <span className="sr-only"> to review</span>
      </span>
    </>
  );
}

/** Layout only: each section loads its own data, and only the active tab's sections are mounted. */
export default function AdminPage(_props: Props) {
  const [searchParams, setSearchParams] = useSearchParams();
  const active = parseAdminTab(searchParams.get("tab"));

  const select = (id: AdminTabId) => {
    if (id === active) return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id === "health") next.delete("tab");
      else next.set("tab", id);
      return next;
    });
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="app-title">Admin</h1>
        </div>
      </header>

      <AdminTabs
        active={active}
        onSelect={select}
        tabs={[
          {
            id: "health",
            label: "Health",
            panel: (
              <>
                <HealthDigestPanel />
                <PipelineTable />
                <CronErrorsPanel />
                <FailedGroupsPanel />
                <GuardSummary />
                <IngestRunLog />
              </>
            ),
          },
          { id: "review", label: "Review", badge: <ReviewBadge />, panel: <SoldCompOutlierPanel /> },
          {
            id: "catalog",
            label: "Catalog",
            panel: (
              <>
                <ZeroResultSearchesPanel />
                <SealedMsrpPanel />
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
