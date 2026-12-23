import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { relativeTime } from "../adminTime";
import { failedGroupEffectivelyAcked } from "../failedGroupAck";
import { supabase } from "../supabaseClient";
import { LoadError, useLoadError } from "./LoadError";

type FailedGroup = {
  group_id: number;
  name: string;
  attempts: number;
  max_attempts: number;
  last_attempt_at: string;
  last_error: string | null;
  /** Ack columns (migration 20261027000000). The ack is PINNED to
      acknowledged_error: it only counts while that still equals last_error, so
      a group that later fails a DIFFERENT way re-enters the digest WARN. */
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  acknowledged_note: string | null;
  acknowledged_error: string | null;
};

/** Sets whose nightly catalog load failed. Renders nothing when there are none. */
export default function FailedGroupsPanel() {
  const failedGroupsQuery = useQuery({
    queryKey: ["admin-failed-groups"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tcgcsv_ingest_failed_groups")
        .select("group_id, name, attempts, max_attempts, last_attempt_at, last_error, acknowledged_at, acknowledged_by, acknowledged_note, acknowledged_error")
        .order("last_attempt_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as FailedGroup[];
    },
    refetchInterval: 60_000,
  });
  const failedGroups = failedGroupsQuery.data;
  const failedGroupsError = useLoadError(failedGroupsQuery);

  const queryClient = useQueryClient();
  // Failed-catalog-group acknowledgement (20261027000000), same shape as the
  // outlier verdict in SoldCompOutlierPanel: acknowledging pins the CURRENT last_error and stops
  // the row counting toward the digest's catalog_failed_groups WARN. The row
  // stays here and stays retryable: acknowledged is not deleted, and the ack
  // expires by itself if the group starts failing a different way.
  const ackMutation = useMutation({
    mutationFn: async (input: { groupId: number; acknowledge: boolean }) => {
      const { error } = await supabase.rpc(
        input.acknowledge
          ? "acknowledge_failed_catalog_group"
          : "unacknowledge_failed_catalog_group",
        { p_group_id: input.groupId },
      );
      if (error) throw error;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-failed-groups"] });
    },
  });

  // Failed-group ack split (20261027000000). The badge must show the
  // UNACKNOWLEDGED count, because that is what the digest's
  // catalog_failed_groups WARN counts: an acknowledged row is still listed
  // below, just not alarming. An ack holds only while its pin still matches the
  // current error (SQL: `acknowledged_error is not distinct from last_error`).
  const unackedFailedGroups = (failedGroups ?? []).filter((g) => !failedGroupEffectivelyAcked(g)).length;
  const ackedFailedGroups = (failedGroups ?? []).filter(failedGroupEffectivelyAcked).length;

  if (!failedGroups?.length && !failedGroupsError) return null;

  return (
    <section>
      <h2>
        Failed Catalog Groups
        {unackedFailedGroups > 0 && (
          <span className="admin-status admin-status--warn" style={{ marginLeft: "0.6em" }}>
            {unackedFailedGroups}
          </span>
        )}
        {ackedFailedGroups > 0 && (
          <span className="text-muted text-xs" style={{ marginLeft: "0.6em", fontWeight: 400 }}>
            ({ackedFailedGroups} acknowledged)
          </span>
        )}
      </h2>
      <LoadError error={failedGroupsError} />
      {failedGroups && failedGroups.length > 0 && (
        <>
          <p className="text-muted text-xs" style={{ marginBottom: "0.5rem" }}>
            Groups whose nightly tcgcsv ingest failed closed {"\u2014"} those sets are running on stale prices. "Acknowledge" marks a known-benign failure (a set tcgcsv dropped, a legitimately unpriced group): the row stays here and stays retryable, it just stops counting toward the digest's catalog_failed_groups WARN until its error changes.
          </p>
          <div className="admin-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Group ID</th>
                  <th>Name</th>
                  <th>Attempts</th>
                  <th>Last attempt</th>
                  <th>Last error</th>
                  <th>Ack</th>
                </tr>
              </thead>
              <tbody>
                {failedGroups.map((g) => {
                  const acked = failedGroupEffectivelyAcked(g);
                  return (
                    <tr key={g.group_id} className={acked ? undefined : "admin-row--error"}>
                      <td>{g.group_id}</td>
                      <td>{g.name}</td>
                      <td>
                        {g.attempts} / {g.max_attempts}
                      </td>
                      <td className="text-muted text-xs" title={g.last_attempt_at}>
                        {relativeTime(g.last_attempt_at)}
                      </td>
                      <td
                        className={acked ? "text-muted text-xs" : "admin-error-text text-xs"}
                        title={g.last_error ?? ""}
                      >
                        {g.last_error
                          ? g.last_error.length > 80
                            ? g.last_error.slice(0, 80) + "…"
                            : g.last_error
                          : "\u2014"}
                      </td>
                      <td className="text-xs" style={{ whiteSpace: "nowrap" }}>
                        {acked ? (
                          <>
                            <span
                              className="admin-status"
                              title={
                                g.acknowledged_note
                                  ? `Acknowledged: ${g.acknowledged_note} \u2014 re-warns if the error changes`
                                  : "Acknowledged \u2014 re-warns if the error changes"
                              }
                            >
                              ✓ acknowledged
                            </span>{" "}
                            <button
                              type="button"
                              disabled={ackMutation.isPending}
                              title={"Clear the acknowledgement \u2014 this group counts toward the digest WARN again"}
                              onClick={() =>
                                ackMutation.mutate({
                                  groupId: g.group_id,
                                  acknowledge: false,
                                })}
                            >
                              Un-ack
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={ackMutation.isPending}
                            title={"Acknowledge: this failure is known/benign \u2014 stop counting it toward the digest WARN until its error changes"}
                            onClick={() =>
                              ackMutation.mutate({
                                groupId: g.group_id,
                                acknowledge: true,
                              })}
                          >
                            Acknowledge
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
