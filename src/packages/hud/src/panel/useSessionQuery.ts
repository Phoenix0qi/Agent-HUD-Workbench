import { useReminders } from "./task-reminders";
import { useDispatch } from "./useDispatch";
import { useDraftSessions } from "./inline-session-state";
import { useReceipts } from "./reply-history";
import { useLayoutEffect, useRef, useState } from "react";
import type {
  PanelLayout,
  SessionsQuery,
  SessionsResponse,
  Snapshot,
} from "@agent-hud/protocol";
import { usePanelQuery } from "../PanelContext";
import { sourceID, sourcesForMark } from "../model";
import {
  noSessionsMatch,
  sessionActivityWindow,
  sessionSearchFilters,
} from "./session-filters";
import { useSessionFind } from "./session-find";
import { distinctPins, useLocalPins, useSessionPins } from "./session-pins";
import { useProjectPins } from "./project-pins";
import {
  DEFAULT_PROJECT_LIMIT,
  projectPreviewLimits,
  useProjectPreferences,
} from "./session-project-preferences";
import { sessionActivityTime } from "./session-project-groups";

export function useSessionQuery(
  snapshot: Snapshot,
  focusVendor: string | undefined,
  layout: NonNullable<PanelLayout["sessions"]>,
  chat: boolean,
  picture: boolean,
  active: boolean,
) {
  const preferences = useProjectPreferences();
  const [retry, setRetry] = useState(0);
  const storedPins = useSessionPins();
  const managed = chat || picture;
  const pins = managed ? storedPins : [];
  const storedLocal = useLocalPins();
  const localPins = managed ? storedLocal : [];
  const projectPins = useProjectPins();
  const pinnedProjects = managed ? projectPins : [];
  const find = useSessionFind(managed);
  const dispatching = chat && !picture && find.filter === "dispatch";
  const drafts = useDraftSessions();
  const receipts = useReceipts();
  const { alarms } = useReminders();
  const search = find.search.trim();
  const filtering = Boolean(search || find.filter !== "all" || find.focus);
  const limit = managed ? 50 : (layout.limit ?? 5);
  const sources = focusVendor
    ? sourcesForMark(snapshot, focusVendor)
    : layout.agents?.length
      ? layout.agents.map((source) => sourceID(snapshot, source))
      : undefined;
  const sessionWindow = sessionActivityWindow(layout.period);
  const filters: SessionsQuery = {
    ...sessionSearchFilters(
      sessionWindow.scope,
      search,
      find.allTime,
      find.focus,
      sources,
      layout.projects,
      find.browseAll,
    ),
    limit,
    ...(chat && managed && !picture && find.filter === "all" && !find.focus
      ? { includeProjectCatalog: true }
      : {}),
    ...(managed && filtering ? { includeTitleHints: true } : {}),
    ...(find.filter === "waiting" ||
    find.filter === "running" ||
    find.filter === "unread"
      ? { state: find.filter }
      : {}),
    ...(dispatching ? { limit: 1 } : {}),
  };
  const viewportKey = JSON.stringify(filters);
  // Changing a read marker never remounts a scrolled list.
  if (managed)
    filters.unreadSessions = distinctPins(receipts.filter((r) => !r.seen));
  const marked = distinctPins(pins, localPins);
  const indexPins = dispatching
    ? distinctPins(marked, drafts, receipts, alarms)
    : find.locate && !picture
      ? distinctPins(marked, [find.locate])
      : marked;
  if (indexPins.length) filters.pinnedSessions = indexPins;
  if (pinnedProjects.length) filters.pinnedProjects = pinnedProjects;
  const params: SessionsQuery =
    managed && !filtering
      ? {
          ...filters,
          projectPreviewLimit: DEFAULT_PROJECT_LIMIT,
          projectPreviewLimits: projectPreviewLimits(preferences),
        }
      : filters;
  const revision = retry
    ? String(snapshot.sessionsRevision) + "/" + retry
    : snapshot.sessionsRevision;
  const result = usePanelQuery<SessionsResponse>(
    "sessions",
    params,
    revision,
    active,
  );
  // A pin changes the index page, not the filter. Keep the committed rows
  // and their counts while the new page fills the vacated preview slot.
  // Never carry a result across a search, scope, source or state change.
  const last = useRef<{ viewportKey: string; data: SessionsResponse } | null>(
    null,
  );
  useLayoutEffect(() => {
    if (result.data) last.current = { viewportKey, data: result.data };
    else if (last.current?.viewportKey !== viewportKey) last.current = null;
  }, [viewportKey, result.data]);
  const pendingPage =
    !result.data && last.current?.viewportKey === viewportKey
      ? last.current.data
      : null;
  const query = pendingPage ? { ...result, data: pendingPage } : result;
  const board = useDispatch(
    params,
    revision,
    dispatching,
    active,
    query.data ?? undefined,
    marked,
    drafts,
    receipts,
    alarms,
  );
  // Snapshot rows paint immediately. The complete index supplies filtered
  // ordering, exact totals and subsequent pages when they are requested.
  const cutoff =
    Date.parse(snapshot.generatedAt) - sessionWindow.days * 86_400_000;
  const fallback =
    query.data || filtering
      ? []
      : snapshot.sessions
          .filter(
            (s) =>
              Date.parse(s.updatedAt) >= cutoff &&
              (!sources || sources.includes(sourceID(snapshot, s.source))) &&
              (picture ||
                !layout.projects?.length ||
                layout.projects.includes(
                  s.projectless
                    ? "unassigned"
                    : (s.project ?? s.cwd ?? "unassigned"),
                )),
          )
          .sort((a, b) => sessionActivityTime(b) - sessionActivityTime(a));
  const rows =
    query.data?.items ?? (managed ? fallback : fallback.slice(0, limit));
  const total = query.data?.total ?? fallback.length;
  const own =
    focusVendor && !rows.length
      ? Number(
          snapshot.sessions.some((s) =>
            sources!.includes(sourceID(snapshot, s.source)),
          ),
        )
      : snapshot.sessions.length;
  const noneMatch = noSessionsMatch(
    layout,
    Boolean(focusVendor),
    rows.length,
    own,
  );
  return {
    preferences,
    pins,
    localPins,
    managed,
    pinnedProjects,
    find,
    search,
    filtering,
    limit,
    sessionWindow,
    pageKey: viewportKey,
    refreshingPins: Boolean(pendingPage),
    viewportKey,
    params,
    revision,
    board,
    query: board ? { ...query, error: query.error || board.error } : query,
    rows: board?.rows ?? rows,
    total,
    noneMatch,
    retry: () => setRetry((attempt) => attempt + 1),
  };
}
