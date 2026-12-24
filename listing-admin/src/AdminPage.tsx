import type { Session } from "@supabase/supabase-js";
import { type Theme } from "./theme";
import SoldCompOutlierPanel from "./SoldCompOutlierPanel";
import SealedMsrpPanel from "./SealedMsrpPanel";
import CronErrorsPanel from "./admin/CronErrorsPanel";
import FailedGroupsPanel from "./admin/FailedGroupsPanel";
import GuardSummary from "./admin/GuardSummary";
import HealthDigestPanel from "./admin/HealthDigestPanel";
import IngestRunLog from "./admin/IngestRunLog";
import PipelineTable from "./admin/PipelineTable";

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

/** Layout only: each section loads its own data. */
export default function AdminPage(_props: Props) {
  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="app-title">Ingest Health</h1>
        </div>
      </header>

      <HealthDigestPanel />
      <PipelineTable />
      <CronErrorsPanel />
      <FailedGroupsPanel />
      <GuardSummary />
      <SoldCompOutlierPanel />
      <SealedMsrpPanel />
      <IngestRunLog />
    </div>
  );
}
