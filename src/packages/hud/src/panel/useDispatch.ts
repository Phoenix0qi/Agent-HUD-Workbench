import type { SessionsQuery, SessionsResponse } from "@agent-hud/protocol";
import { usePanelQuery } from "../PanelContext";
import { buildDispatch } from "./dispatch";
import type { Alarm } from "./task-reminders";
import type { Receipt } from "./reply-history";
import type { SessionPin } from "./session-pins";

// The ordinary project preview deliberately leaves out long-running and
// waiting tasks below the fold. Query each state against the entire index
// only while the dispatch view is active. A per-project preview sized to the
// full state count is independent of the 200-row flat page limit.
export function useDispatch(
  params: SessionsQuery,
  revision: number | string | undefined,
  enabled: boolean,
  active: boolean,
  page: SessionsResponse | undefined,
  pins: SessionPin[],
  drafts: SessionPin[],
  receipts: Receipt[],
  alarms: Alarm[],
) {
  const { scope, projects, sources, search } = params;
  const stateQuery = (state: "waiting" | "running"): SessionsQuery => ({
    scope,
    projects,
    sources,
    search,
    state,
    includeTitleHints: true,
    projectPreviewLimit: Math.max(200, page?.stateCounts?.[state] ?? 0),
  });
  const waiting = usePanelQuery<SessionsResponse>(
    "sessions",
    stateQuery("waiting"),
    revision,
    enabled && active,
  );
  const running = usePanelQuery<SessionsResponse>(
    "sessions",
    stateQuery("running"),
    revision,
    enabled && active,
  );
  if (!enabled) return null;
  return {
    ...buildDispatch(
      [waiting.data ?? undefined, running.data ?? undefined, page],
      pins,
      drafts,
      receipts,
      alarms,
    ),
    loading: !page || !waiting.data || !running.data,
    error: waiting.error || running.error,
  };
}
