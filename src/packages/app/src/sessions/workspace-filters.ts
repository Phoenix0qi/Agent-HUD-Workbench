import type { SessionsQuery, SessionsResponse } from "@agent-hud/protocol";
import type { Translate } from "@agent-hud/ui/format";
import {
  localFirst,
  sessionKey,
  type SessionPin,
} from "@agent-hud/hud/session-pins";

export const workspaceStates = ["all", "waiting", "running", "unread"] as const;
export const unassigned = "__unassigned__";
export type WorkspaceFilters = {
  project: string;
  search: string;
  state: (typeof workspaceStates)[number];
};

export const initialWorkspaceFilters: WorkspaceFilters = {
  project: "",
  search: "",
  state: "all",
};

export function workspaceQuery(
  { project, search, state }: WorkspaceFilters,
  pins: SessionPin[] = [],
  unreadSessions?: SessionPin[],
) {
  return {
    scope: "all",
    rootsOnly: true,
    ...(project ? { project: project === unassigned ? null : project } : {}),
    ...(unreadSessions && { unreadSessions }),
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(state === "all" ? {} : { state }),
    ...(project && pins.length ? { pinnedSessions: pins } : {}),
  } satisfies SessionsQuery;
}

// Pin changes only reorder or supplement the same rows. Keep the selection
// and rendered list in place while Core fetches pins outside the loaded page.
export function workspaceMatches(
  filters: WorkspaceFilters,
  key: string,
  anyState = false,
) {
  const prior: SessionsQuery = JSON.parse(key);
  return (
    prior.scope === "all" &&
    prior.rootsOnly === true &&
    (prior.project === null ? unassigned : (prior.project ?? "")) ===
      filters.project &&
    (prior.search ?? "") === filters.search.trim() &&
    (anyState || (prior.state ?? "all") === filters.state)
  );
}

export function projectOption(
  path: string | null,
  label: string,
  page: Pick<SessionsResponse, "projectActivity" | "projectLabels"> | null,
  t: Translate,
) {
  const counts = page?.projectActivity?.[path ?? "unassigned"];
  return [
    path ? page?.projectLabels?.[path] || label : t("Unassigned"),
    counts?.running ? t("Running") + " " + counts.running : null,
    counts?.unread ? t("Unread") + " " + counts.unread : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function workspaceRows<T extends SessionPin>(
  items: T[],
  project: string,
  pins: readonly SessionPin[],
  nextOffset: number | null = null,
) {
  if (!project || (!pins.length && nextOffset === null)) return items;
  const rank = new Map(pins.map((pin, index) => [sessionKey(pin), index]));
  const { pinned, others } = localFirst(items, rank);
  // When a deep pin is removed it must not flash at the page bottom
  // while the first unpinned rows are being refreshed.
  return [
    ...pinned,
    ...(nextOffset === null ? others : others.slice(0, nextOffset)),
  ];
}

/** Counts cover the full index before the state filter and pagination.
 * Changing just the state can reuse them while the next page is in flight.
 * Never show totals from a different project or search. */
export function workspaceTotals(
  filters: WorkspaceFilters,
  page: ({ key: string } & Pick<SessionsResponse, "stateCounts">) | null,
) {
  if (!page?.stateCounts) return;
  if (workspaceMatches(filters, page.key, true)) return page.stateCounts;
}
