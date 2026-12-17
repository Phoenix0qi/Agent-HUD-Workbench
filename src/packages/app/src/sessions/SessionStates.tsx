import type { SessionsResponse } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { useUnreadSessions } from "./SessionRead";
import { workspaceStates, type WorkspaceFilters } from "./workspace-filters";

type State = WorkspaceFilters["state"];
export function SessionStates({
  value,
  change,
  counts,
  workspace = false,
}: {
  value: State;
  change: (state: State) => void;
  counts?: SessionsResponse["stateCounts"];
  workspace?: boolean;
}) {
  const t = useT();
  const markers = useUnreadSessions();
  const labels = {
    all: t("All"),
    waiting: t("Awaiting input"),
    running: t("Running"),
    unread: t("Unread"),
  };
  return (
    <div
      className={workspace ? "workspace-states" : "record-states"}
      role="group"
      aria-label={t("Session list")}
    >
      {workspaceStates
        .filter((state) => state !== "unread" || markers)
        .map((state) => (
          <button
            key={state}
            type="button"
            data-state={state}
            aria-pressed={value === state}
            onClick={() => change(state)}
          >
            <span>{labels[state]}</span>
            <strong data-nonzero={!!counts?.[state]}>
              {counts?.[state] ?? "—"}
            </strong>
          </button>
        ))}
    </div>
  );
}
