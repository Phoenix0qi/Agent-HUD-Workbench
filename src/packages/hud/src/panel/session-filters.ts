import type { PanelLayout, SessionsQuery } from "@agent-hud/protocol";

export type AgentFocus = {
  key: string;
  label: string;
  projects: string[];
  source: string;
};

/** Browsing keeps its display period. A title search reaches older chats
 * without changing the user's saved panel, project or agent settings. */
export function sessionSearchFilters(
  scope: SessionsQuery["scope"],
  search: string,
  allTime: boolean,
  focus: AgentFocus | null,
  sources?: string[],
  projects?: string[],
  browseAll = false,
): SessionsQuery {
  const term = search.trim();
  return {
    scope: (term ? allTime : browseAll) ? "all" : scope,
    ...(term ? { search: term } : {}),
    ...(focus
      ? { sources: [focus.source], projects: focus.projects }
      : {
          ...(sources ? { sources } : {}),
          ...(projects?.length ? { projects } : {}),
        }),
  };
}

/** Saved layouts can reach the renderer directly with legacy scope or duration names. */
export function sessionActivityWindow(period?: string) {
  if (period && ["day", "active", "1h", "6h", "12h", "24h"].includes(period))
    return { scope: "active", days: 1 } as const;
  if (period && ["week", "recent", "48h", "3d", "7d"].includes(period))
    return { scope: "recent", days: 7 } as const;
  return { scope: "month", days: 30 } as const;
}

/** Whether the panel's empty Sessions section says that no session matches
 * rather than that there are none yet (Open's PanelSessionRows.noneMatch):
 * only the layout's own filters, its agents and projects, leave
 * sessions out, and only when the panel has sessions to leave out. An agent's
 * own panel lists that agent's sessions; that is what it shows, not a filter.
 * - `shown`: the rows the section lists.
 * - `own`: the sessions the panel lists without the layout's filters: all of
 *   them, or in an agent's own panel that agent's. */
export function noSessionsMatch(
  layout: PanelLayout["sessions"] = {},
  focused: boolean,
  shown: number,
  own: number,
): boolean {
  const filtered = Boolean(
    (!focused && layout.agents?.length) || layout.projects?.length,
  );
  return filtered && shown === 0 && own > 0;
}
